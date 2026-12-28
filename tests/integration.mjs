import { createServer } from "node:net";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { start, backfill } from "../local/runtime.mjs";
import { readFile, mkdtemp, mkdir } from "node:fs/promises";
await mkdir(".wrangler", { recursive: true });
const storage = await mkdtemp(".wrangler/gallery-integration-");
let server = await start({ storage });
async function checkPrivacy(sites) {
  const home = await (await fetch(server.origin)).text();
  assert.match(
    home,
    /<footer[^>]*>[^]*?<a href="\/privasi">Kebijakan Privasi<\/a>/,
  );
  const url = server.origin + "/privasi";
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(url, { method, redirect: "manual" });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    if (sites) {
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("x-frame-options"), "DENY");
      assert.equal(
        response.headers.get("referrer-policy"),
        "strict-origin-when-cross-origin",
      );
      assert.equal(response.headers.get("cache-control"), "no-cache");
    }
    const html = await response.text();
    if (method === "HEAD") assert.equal(html, "");
    else {
      const source = await readFile("src/web/privasi.html", "utf8");
      assert.equal(html.split("<body>")[1], source.split("<body>")[1]);
      assert.match(
        html,
        /rel="canonical" href="https:\/\/codex-idn\.faldi-id\.chatgpt\.site\/privasi"/,
      );
      assert.match(html, /<html lang="id">/);
      assert.match(html, /<title>Kebijakan Privasi/);
      assert.match(html, /Permintaan penghapusan/);
      assert.match(html, /Kembali ke galeri/);
      assert.doesNotMatch(
        html,
        /<script|app\.js|https?:(?!\/\/codex-idn\.faldi-id\.chatgpt\.site\/)|\/api\/|__clerk|@/i,
      );
    }
  }
  if (sites) {
    const post = await fetch(url, { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");
    assert.equal((await fetch(url + "/other")).status, 404);
  }
  console.log(sites ? "Sites" : "Demo", "public privacy GET and HEAD OK");
}
async function checkMeetup() {
  const home = await (await fetch(server.origin)).text();
  assert.match(home, /<a href="\/meetup">Meetup<\/a>/);
  assert.doesNotMatch(home, /\/events\/community.webp/);
  const response = await fetch(server.origin + "/meetup");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>Meetup · Codex Community Indonesia<\/title>/);
  assert.match(html, /href="https:\/\/luma\.com\/codex-community"/);
  assert.match(html, /Online\s+via\s+Zoom/);
  assert.match(html, /Meetup sebelumnya/);
  // Dates are the public Luma listings in Jakarta time. Allow later additions.
  const archive = html.slice(html.indexOf("Meetup sebelumnya"));
  let previous = -1;
  for (const [slug, date] of [
    ["e8k42d81", "2026-12-19"],
    ["dtu7sxtr", "2026-11-15"],
    ["a7x5kjwz", "2026-09-12"],
    ["keng8c0n", "2026-07-18"],
    ["1gtp0tux", "2026-06-13"],
  ]) {
    const index = archive.indexOf(`href="https://luma.com/${slug}"`);
    assert.ok(index > previous, `Missing or out-of-order event: ${slug}`);
    const link = archive.slice(index, archive.indexOf("</a>", index));
    assert.ok(link.includes(`datetime="${date}"`));
    previous = index;
  }
  assert.equal(await (await fetch(server.origin + "/meetup/")).text(), html);
  console.log("Public Meetup navigation, calendar and dated Luma archive OK");
}
async function api(
  path,
  method = "GET",
  cookie = "",
  body,
  expected = 200,
  headers = {},
) {
  const r = await fetch(server.origin + "/api/" + path, {
    method,
    headers: {
      cookie,
      origin: server.origin,
      connection: "close",
      "content-type": "application/json",
      ...headers,
    },
    body: body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const str = await r.text();
  assert.equal(
    r.status,
    expected,
    method + " " + path + " " + str.slice(0, 140),
  );
  return path === "session" && method === "POST" && expected === 200
    ? r.headers.get("set-cookie").split(";")[0]
    : JSON.parse(str);
}
try {
  await checkPrivacy(false);
  await checkMeetup();
  const { providerId } = await import("../src/shared.ts");
  for (const raw of [
    "youtu.be/abcdefghijk?si=test",
    "youtube.com/watch?v=abcdefghijk&t=4",
    "www.youtube.com/shorts/abcdefghijk",
    "m.youtube.com/embed/abcdefghijk",
    "youtube.com/live/abcdefghijk",
  ])
    assert.equal(providerId("https://" + raw, "youtube"), "abcdefghijk");
  for (const raw of [
    "twitter.com/example/status/123",
    "mobile.x.com/i/web/status/123?track=1",
    "www.twitter.com/example/status/123",
  ])
    assert.equal(providerId("https://" + raw, "tweet"), "123");
  for (const raw of [
    "http://youtu.be/abcdefghijk",
    "https://youtube.com/watch?v=abcdefghijk&v=abcdefghijk",
    "https://youtu.be/abcdefghijk?v=abcdefghijk",
    "https://x.com:3000/i/web/status/123",
    "https://x.com.evil.example/user/status/123",
    "https://example.org@x.com/user/status/123",
    "https://x.com/a/%2e%2e/user/status/123",
    "https://youtu.be/%61bcdefghijk",
    "https://youtube.com/redirect?v=abcdefghijk",
    "https://twitter.com/user/status/abc",
  ]) {
    for (const key of ["tweet", "youtube"])
      assert.equal(providerId(raw, key), undefined);
  }
  console.log(
    "AC7 trusted provider paths, tracking, deceptive links and ambiguous IDs OK",
  );
  await api("projects", "POST", "", { organizer: true }, 401);
  const a = await api("session", "POST", "", { account: "maker" });
  const viewer = "viewer?id=demo-game";
  await api(viewer, "GET", "", undefined, 401);
  for (const path of [
    "viewer",
    viewer + "&id=demo-game",
    viewer + "&role=owner",
    "viewer?id=%27",
    "viewer?" + Array.from({ length: 25 }, (_, i) => "id=" + i).join("&"),
  ])
    await api(path, "GET", a, undefined, 400);
  const state = await fetch(server.origin + "/api/" + viewer + "&id=missing", {
    headers: { cookie: a },
  });
  assert.equal(state.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await state.json(), [
    { id: "demo-game", canEdit: 0, voted: 0, votes: 84 },
  ]);
  console.log(
    "Viewer authentication, bounded IDs, private fields and no-store OK",
  );
  const cover = await readFile("local/art/bakmi.webp");
  const upload = () =>
    api("covers", "POST", a, cover, 200, { "content-type": "image/webp" });
  const draft = {
    name: "Cerita",
    built: "Saya membuat ini",
    codex: "Codex membantu menguji " + "??".repeat(200),
    category: "sites",
    url: "https://x.com/example/status/123",
    own: true,
    requestKey: crypto.randomUUID(),
    cover: (await upload()).cover,
  };
  assert.equal((await api("session", "GET", a)).creatorId, undefined);
  await api(
    "projects",
    "POST",
    a,
    { ...draft, creatorId: "1".repeat(32) },
    400,
  );
  const create = () => api("projects", "POST", a, draft);
  const [p, q] = await Promise.all([create(), create()]);
  assert.ok(p.id && p.id === q.id);
  assert.deepEqual(p, q);
  assert.equal(p.slug, "cerita");
  const named = await api("projects/" + p.slug);
  assert.deepEqual(named, await api("projects/" + p.id));
  assert.equal(named.creatorSlug, "ayu-wibowo");
  assert.equal((await api("session", "GET", a)).creatorSlug, named.creatorSlug);
  assert.deepEqual(
    await api("creators/" + named.creatorSlug),
    await api("creators/" + named.creatorId),
  );
  await api("projects/" + p.slug + "/vote", "PUT", a, {}, 404);
  await api("projects/" + p.slug, "PUT", a, draft, 403);
  assert.deepEqual(await api("viewer?id=" + p.slug, "GET", a), []);
  await api("admin/backfill-slugs", "POST", a, {}, 403);
  await api("admin/backfill-slugs", "POST", "", {}, 401);
  const self = (await api("session", "GET", a)).creatorId;
  assert.match(self, /^[0-9a-f]{32}$/);
  assert.equal((await api("projects/" + p.id)).creatorId, self);
  const projects = async (q = "") => (await api("projects" + q)).items;
  const ids = async (q) => (await projects(q)).map((p) => p.id);
  const b = await api("session", "POST", "", { account: "member" });
  const foreign = (
    await api("covers", "POST", b, cover, 200, { "content-type": "image/webp" })
  ).cover;
  await api(
    "projects",
    "POST",
    a,
    {
      ...draft,
      requestKey: crypto.randomUUID(),
      photos: [draft.cover, foreign],
    },
    403,
  );
  const admin = await api("session", "POST", "", { account: "organizer" });
  const { db } = server;
  const path = "projects/" + p.id;
  assert.equal(
    (
      await db
        .prepare("SELECT owner FROM projects WHERE id=?")
        .bind(p.id)
        .first()
    ).owner,
    "maker",
  );
  assert.deepEqual(await ids(""), [
    "demo-game",
    "demo-film",
    "demo-site",
    "demo-app",
    "demo-motion",
    "demo-art",
  ]);
  assert.deepEqual(await ids("?view=popular"), [
    "demo-app",
    "demo-game",
    "demo-site",
    "demo-film",
    "demo-art",
    "demo-motion",
    p.id,
  ]);
  assert.deepEqual(await ids("?view=latest"), [
    p.id,
    "demo-app",
    "demo-film",
    "demo-art",
    "demo-site",
    "demo-game",
    "demo-motion",
  ]);
  for (const view of ["latest", "popular"])
    assert.ok(
      (await projects("?view=" + view)).every((x) => !("codexExcerpt" in x)),
    );
  for (const view of ["latest", "popular", "featured"])
    for (const category of ["sites", "video", "games", "apps", "other"]) {
      const expected = (await projects("?view=" + view))
        .filter((x) => x.category === category)
        .map((x) => x.id);
      assert.deepEqual(
        await ids("?view=" + view + "&category=" + category),
        expected,
      );
    }
  assert.deepEqual(
    Object.keys(await api(path)).sort(),
    "built canEdit category challenge codex cover creatorId creatorSlug slug photos tweet featured id maker name tools url voted votes"
      .split(" ")
      .sort(),
  );
  await api("projects/missing", "GET", "", undefined, 404);
  await api("projects?view=constructor", "GET", "", undefined, 400);
  console.log("AC1/2 sorted views, filters, public fields and 404 OK");
  await api(path + "/vote", "PUT", "demo_session=fake", {}, 401);
  await api(path + "/vote", "PUT", a, {}, 403, {
    origin: "https://invalid.example",
  });
  await api(path + "/feature", "PUT", a, { organizer: true }, 403);
  await api("projects/missing/feature", "PUT", admin, {}, 404);
  await api("projects", "POST", a, { ...draft, name: "Changed" }, 409);
  await api("projects", "POST", b, draft, 403);
  for (const invalid of [
    { maker: "Hacker" },
    { youtube: "https://example.com/watch?v=abcdefghijk" },
    { tweet: "https://x.com@evil.example/me/status/123" },
    { owner: "organizer" },
    { own: false },
    { name: " " },
    { category: "invalid" },
    { url: "javascript:alert(1)" },
    { url: "https://a:b@example.org" },
    { codex: "" },
    { cover: "" },
    { name: "a".repeat(101) },
    { built: "x".repeat(3001) },
  ])
    await api("projects", "POST", a, { ...draft, ...invalid }, 400);
  await api("projects", "POST", a, { ...draft, built: "x".repeat(32769) }, 413);
  for (const [bytes, type, status] of [
    [Buffer.from("not an image"), "image/png", 415],
    [cover, "image/jpeg", 415],
    [
      Buffer.from(
        "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==",
        "base64",
      ),
      "image/jpeg",
      415,
    ],
    [Buffer.alloc(3145729), "image/png", 413],
    [
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
      "image/png",
      415,
    ],
  ]) {
    await api("covers", "POST", a, bytes, status, { "content-type": type });
    if (type === "image/jpeg" && bytes[0] === 255) {
      // APP1 Exif with an empty little-endian TIFF directory.
      const exif = Buffer.from(
        "ffe1001645786966000049492a0008000000000000000000",
        "hex",
      );
      const photo = Buffer.concat([
        bytes.subarray(0, 20),
        exif,
        bytes.subarray(20),
      ]);
      const response = await api("covers", "POST", a, photo, 415, {
        "content-type": type,
      });
      assert.match(response.error, /metadata/i);
    }
  }
  // Valid 1x1 PNG containing a synthetic Location tEXt chunk.
  const tagged = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAWdEVYdExvY2F0aW9uAFN5bnRoZXRpYyBHUFMDwKS9AAAAAElFTkSuQmCC",
    "base64",
  );
  const rejected = await api("covers", "POST", a, tagged, 415, {
    "content-type": "image/png",
  });
  assert.match(rejected.error, /metadata/i);
  console.log("AC4 JPEG EXIF and PNG Location metadata rejected before upload");
  const bCover = await api("covers", "POST", b, cover, 200, {
    "content-type": "image/webp",
  });
  assert.equal((await fetch(server.origin + bCover.cover)).status, 404);
  const other = await api("projects", "POST", b, {
    ...draft,
    cover: bCover.cover,
    name: "<script>test</script>",
    url: "https://youtu.be/abc",
  });
  assert.notEqual(other.id, p.id);
  assert.equal((await api("projects/" + other.id)).maker, "Bayu Putra");
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) n FROM projects WHERE owner='maker'")
        .first()
    ).n,
    1,
  );
  console.log(
    "AC3/4 denied forgery, origin, unsafe payloads, invalid images and size; concurrent replay and separate owner OK",
  );
  const vote = (cookie, method = "PUT") => api(path + "/vote", method, cookie);
  assert.deepEqual(
    (await Promise.all([vote(a), vote(a)])).map((r) => r.votes),
    [1, 1],
  );
  assert.equal((await vote(b)).votes, 2);
  for (let i = 0; i < 2; i++) assert.equal((await vote(a, "DELETE")).votes, 1);
  assert.equal((await api(path, "GET", b)).voted, 1);
  assert.equal((await api(path)).voted, 0);
  assert.equal(
    (
      await db
        .prepare("SELECT voter FROM votes WHERE project=?")
        .bind(p.id)
        .first()
    ).voter,
    "member",
  );
  assert.equal((await ids("?view=popular")).at(-2), p.id);
  for (const method of ["PUT", "PUT", "DELETE", "DELETE"]) {
    assert.equal((await api(path + "/feature", method, admin)).votes, 1);
    assert.equal((await ids("")).includes(p.id), method === "PUT");
    if (method === "PUT") {
      const pick = (await projects("?view=featured")).find(
        (x) => x.id === p.id,
      );
      assert.equal(
        pick.codexExcerpt,
        Array.from(draft.codex).slice(0, 180).join(""),
      );
      assert.ok(!("codex" in pick));
    }
  }
  const bucket = await server.mf.getR2Bucket("COVERS");
  const count = async () => (await bucket.list()).objects.length;
  const legacy = "/api/covers/" + crypto.randomUUID();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await bucket.put(legacy, png, {
    httpMetadata: { contentType: "image/png" },
    customMetadata: { owner: "maker" },
  });
  const old = { ...draft, cover: legacy, requestKey: crypto.randomUUID() };
  const fields = [
    old.name,
    old.category,
    legacy,
    old.built,
    old.codex,
    "",
    "",
    old.url,
  ];
  await db
    .prepare(
      "INSERT INTO projects VALUES ('legacy','maker',?,?,'Legacy',?,?,?,?,?,?,?,?,1,NULL)",
    )
    .bind(old.requestKey, JSON.stringify(fields), ...fields)
    .run();
  assert.deepEqual((await api("projects/legacy")).photos, [legacy]);
  assert.equal((await api("projects", "POST", a, old)).id, "legacy");
  const oldImage = await fetch(server.origin + legacy);
  assert.equal(oldImage.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await oldImage.arrayBuffer()), png);

  assert.equal(
    (await api("admin/backfill-slugs", "POST", admin, {})).processed,
    1,
  );
  assert.equal(
    (await api("admin/backfill-slugs", "POST", admin, {})).processed,
    0,
  );
  const target = "projects/legacy";
  const originalSlug = (await api(target)).slug;
  assert.ok(originalSlug);
  const edit = {
    ...old,
    photos: [legacy],
    revision: 0,
    requestKey: crypto.randomUUID(),
    name: "Cerita baru",
    category: "apps",
    url: "https://example.org",
    youtube: "https://youtu.be/abcdefghijk?t=42",
    tweet: "https://x.com/example/status/123?s=20",
  };
  const readOwner = () => api(target, "GET", a);
  assert.equal((await readOwner()).revision, 0);
  for (const who of ["", b, admin]) {
    const view = await api(target, "GET", who);
    assert.equal(view.canEdit, false);
    assert.ok(
      !/owner|requestKey|payload|attempt|digest|revision/.test(
        JSON.stringify(view),
      ),
    );
    await api(target, "PUT", who, edit, who ? 403 : 401);
  }
  await api(target, "PUT", a, edit, 403, { origin: "https://foreign.example" });
  for (const bad of [
    { owner: "maker" },
    { featured: 1 },
    { revision: null },
    { revision: -1 },
    { revision: 1.1 },
    { photos: [] },
    { photos: [foreign] },
    { photos: Array(7).fill(legacy) },
    { url: "javascript:alert(1)" },
  ])
    await api(target, "PUT", a, { ...edit, ...bad }, 400);
  await api(target, "PUT", a, { ...edit, photos: [legacy, foreign] }, 403);
  await api(
    target,
    "PUT",
    a,
    { ...edit, photos: [legacy, draft.cover, (await upload()).cover] },
    400,
  );
  assert.equal((await readOwner()).revision, 0);
  await api(target + "/feature", "PUT", admin);
  await api(target + "/vote", "PUT", b);
  const invariants = () =>
    db
      .prepare(
        "SELECT id,owner,maker,created,featured,requestKey,payload FROM projects WHERE id='legacy'",
      )
      .first();
  const original = await invariants();
  const variants = [
    edit,
    {
      ...edit,
      name: "Versi kedua",
      requestKey: crypto.randomUUID(),
      photos: [legacy, draft.cover],
    },
  ];
  const saves = await Promise.all(
    variants.map((body) =>
      fetch(server.origin + "/api/" + target, {
        method: "PUT",
        headers: {
          cookie: a,
          origin: server.origin,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    ),
  );
  assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
  const won = variants[saves.findIndex((r) => r.ok)];
  await api(target, "PUT", a, won);
  await api(target, "PUT", a, { ...won, name: "Changed" }, 409);
  const current = await readOwner();
  assert.equal(current.youtubeUrl, won.youtube);
  assert.equal(current.tweetUrl, won.tweet);
  assert.equal(current.url, won.url);
  await api(target, "PUT", a, { ...won, youtube: won.youtube + "0" }, 409);
  assert.equal(current.slug, originalSlug);
  assert.equal((await api("projects/" + originalSlug)).id, "legacy");
  assert.equal(current.canEdit, true);
  assert.equal(current.revision, 1);
  assert.equal(current.name, won.name);
  assert.equal(current.votes, 1);
  assert.deepEqual(current.photos, won.photos);
  for (const list of [
    "projects?view=latest",
    "projects?category=apps",
    "creators/" + self,
  ])
    assert.equal(
      (await api(list)).items.find((x) => x.id === "legacy").name,
      won.name,
    );
  const next = {
    ...edit,
    revision: 1,
    requestKey: crypto.randomUUID(),
    name: "Final",
    cover: draft.cover,
    photos: [draft.cover],
    youtube: "",
    tweet: "",
  };
  await db.exec(
    "CREATE TRIGGER fail_media BEFORE UPDATE ON media BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  await api(target, "PUT", a, next, 500);
  assert.deepEqual(await readOwner(), current);
  await db.exec("DROP TRIGGER fail_media");
  await api(target, "PUT", a, next);
  await api(target, "PUT", a, won, 409);
  assert.equal((await api("projects", "POST", a, old)).id, "legacy");
  assert.deepEqual(await invariants(), original);
  assert.equal((await readOwner()).name, "Final");
  assert.equal((await readOwner()).youtubeUrl, undefined);
  assert.equal((await readOwner()).tweetUrl, undefined);
  assert.equal((await readOwner()).youtube, undefined);
  assert.equal((await readOwner()).tweet, undefined);
  assert.deepEqual((await readOwner()).photos, [draft.cover]);
  console.log(
    "Owner edits: authorization, concurrent revision, replay, rollback, preserved credit/activity, gallery and legacy PNG OK",
  );
  await db.exec("DELETE FROM projects WHERE id='legacy'");
  console.log("AC6 legacy payload replay and original PNG GET OK");
  {
    const url = "https://youtu.be/abcdefghijk";
    const publish = {
      ...draft,
      url,
      photos: [draft.cover],
      requestKey: crypto.randomUUID(),
    };
    const saved = await api("projects", "POST", a, publish);
    const path = "projects/" + saved.id;
    const update = {
      ...publish,
      name: "Updated",
      revision: 0,
      requestKey: crypto.randomUUID(),
    };
    await api(path + "/vote", "PUT", b);
    await api(path, "PUT", a, update);
    const youtube = url + "?t=42";
    // A new receipt without dedicated links must never match via the old format.
    await api("projects", "POST", a, { ...publish, youtube }, 409);
    await api(path, "PUT", a, { ...update, youtube }, 409);

    // Pre-upgrade metadata synthesized the short URL and stored only provider IDs.
    const receipt = (body) =>
      JSON.stringify([
        [
          body.name,
          body.category,
          body.cover,
          body.built,
          body.codex,
          "",
          "",
          url,
        ],
        body.photos,
        "abcdefghijk",
        null,
      ]);
    const hash = createHash("sha256")
      .update(JSON.stringify([update.revision, receipt(update)]))
      .digest("hex");
    await db.batch([
      db
        .prepare("UPDATE projects SET payload=? WHERE id=?")
        .bind(receipt(publish), saved.id),
      db
        .prepare("UPDATE project_edits SET digest=? WHERE project=?")
        .bind(hash, saved.id),
    ]);
    const state = () =>
      db
        .prepare(
          `SELECT payload,digest,attempt,revision,
        (SELECT count(*) FROM projects) AS projects,
        (SELECT count(*) FROM mcp_outbox) AS events
        FROM projects JOIN project_edits ON project=id WHERE id=?`,
        )
        .bind(saved.id)
        .first();
    const before = await state();
    assert.equal(before.revision, 1);
    const originalPost = { ...publish, url: "", youtube };
    const originalEdit = { ...update, youtube };
    for (const [route, method, body] of [
      ["projects", "POST", originalPost],
      [path, "PUT", originalEdit],
    ]) {
      assert.deepEqual(await api(route, method, a, body), saved);
      await api(route, method, a, { ...body, name: "Changed" }, 409);
    }
    await api(path, "PUT", a, { ...originalEdit, revision: 1 }, 409);
    assert.deepEqual(await state(), before);
    assert.equal((await api(path)).votes, 1);
    await db.prepare("DELETE FROM projects WHERE id=?").bind(saved.id).run();
    console.log(
      "AC4 pre-upgrade POST and PUT replay, conflicts and unchanged state OK",
    );
  }
  const initial = await count();
  const headers = {
    "content-type": "image/webp",
    "Idempotency-Key": crypto.randomUUID(),
  };
  const bytes = await readFile("local/art/gema.webp");
  const stage = () => api("covers", "POST", a, bytes, 200, headers);
  const [one, two] = await Promise.all([stage(), stage()]);
  assert.deepEqual(one, two);
  await api("covers", "POST", a, cover, 409, headers);
  for (const [offset, value] of [
    [4, 1],
    [12, 65],
    [16, 0],
    [23, 1],
    [26, 255],
  ]) {
    const bad = Buffer.from(bytes);
    bad.writeUInt32LE(value, offset);
    await api("covers", "POST", a, bad, 415, { "content-type": "image/webp" });
  }
  assert.equal(await count(), initial + 1);
  const photos = [draft.cover, one.cover];
  for (const name of ["langit", "pulang", "ruang", "saku"])
    photos.push(
      (
        await api(
          "covers",
          "POST",
          a,
          await readFile("local/art/" + name + ".webp"),
          200,
          { "content-type": "image/webp" },
        )
      ).cover,
    );
  const multi = {
    ...draft,
    requestKey: crypto.randomUUID(),
    photos,
    youtube: "https://youtu.be/abcdefghijk?t=1",
  };
  for (const bad of [
    [draft.cover, draft.cover],
    photos.concat(foreign),
    [],
    [one.cover],
  ])
    await api("projects", "POST", a, { ...multi, photos: bad }, 400);
  await api(
    "projects",
    "POST",
    a,
    { ...multi, photos: [draft.cover, "/api/covers/" + crypto.randomUUID()] },
    403,
  );
  await db.exec(
    "CREATE TRIGGER fail_photo BEFORE INSERT ON photos WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  await api("projects", "POST", a, multi, 500);
  assert.equal(
    await db
      .prepare("SELECT id FROM projects WHERE requestKey=?")
      .bind(multi.requestKey)
      .first(),
    null,
  );
  assert.equal((await fetch(server.origin + one.cover)).status, 404);
  await db.exec("DROP TRIGGER fail_photo");
  const publish = () => api("projects", "POST", a, multi);
  const [winner, replay] = await Promise.all([publish(), publish()]);
  assert.deepEqual(winner, replay);
  const reordered = [...photos];
  [reordered[1], reordered[2]] = [reordered[2], reordered[1]];
  await api("projects", "POST", a, { ...multi, photos: reordered }, 409);
  const raceKey = crypto.randomUUID();
  const conflict = await Promise.all(
    [photos, reordered].map((order) =>
      fetch(server.origin + "/api/projects", {
        method: "POST",
        headers: {
          cookie: a,
          origin: server.origin,
          "content-type": "application/json",
        },
        body: JSON.stringify({ ...multi, requestKey: raceKey, photos: order }),
      }),
    ),
  );
  assert.deepEqual(conflict.map((r) => r.status).sort(), [200, 409]);
  const index = conflict.findIndex((r) => r.ok);
  const raceId = (await conflict[index].json()).id;
  assert.deepEqual(
    (await api("projects/" + raceId)).photos,
    [photos, reordered][index],
  );
  await db.prepare("DELETE FROM projects WHERE id=?").bind(raceId).run();
  const detail = await api("projects/" + winner.id);
  assert.deepEqual(detail.photos, photos);
  assert.equal(detail.youtubeUrl, multi.youtube);
  await api(
    "projects",
    "POST",
    a,
    { ...multi, youtube: multi.youtube + "0" },
    409,
  );
  assert.equal(detail.youtube, "abcdefghijk");
  assert.equal(detail.tweet, "123");
  const stored = await fetch(server.origin + one.cover);
  assert.equal(stored.headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
  assert.ok(
    (await projects("?view=latest")).every(
      (row) => !("photos" in row) && !("youtube" in row),
    ),
  );
  console.log(
    "AC5/6 six ordered photos, private staging, immutable upload, rollback and replay OK",
  );
  await server.mf.dispose();
  server = await start({ storage });
  assert.equal((await api("session", "GET", a)).creatorId, self);
  assert.ok((await ids("?view=latest")).includes(p.id));
  assert.equal((await api(path)).votes, 1);
  assert.deepEqual((await api("projects/" + winner.id)).photos, photos);
  assert.deepEqual(
    Buffer.from(await (await fetch(server.origin + draft.cover)).arrayBuffer()),
    cover,
  );
  console.log(
    "AC4-6 restart with D1/R2, race totals 1,2,1 and idempotent curation OK",
  );
  await server.db.exec(
    "UPDATE projects SET featured=NULL WHERE category='games'",
  );
  assert.deepEqual(await ids("?category=games"), []);
  await server.db.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<40) INSERT INTO projects SELECT 'extra-'||i,'test',i,'','Sample','Test','other','/art/gema.webp','Built','Codex','','','',9,NULL FROM n",
  );
  await backfill(server.db);
  const list = [];
  for (const page of [1, 2, 3]) {
    const r = await api("projects?view=latest&page=" + page);
    assert.equal(r.items.length, page === 3 ? 1 : 24);
    assert.equal(r.more, page < 3);
    list.push(...r.items.map((x) => x.id));
  }
  assert.equal(new Set(list).size, 49);
  const { galleryQuery } = await import("../src/worker/gallery.ts");
  for (const view of ["popular", "featured", "latest"]) {
    const plan = await server.db
      .prepare("EXPLAIN QUERY PLAN " + galleryQuery(view, false))
      .bind("", 0)
      .all();
    console.log(view, plan.results.map((x) => x.detail).join(", "));
  }
  console.log("AC8 unique 49 projects across 24/24/1");
  const { db: upgraded } = server;
  await upgraded.exec(
    "CREATE TRIGGER fail_first BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  const first = {
    ...draft,
    cover: (
      await api("covers", "POST", admin, cover, 200, {
        "content-type": "image/webp",
      })
    ).cover,
  };
  await api("projects", "POST", admin, first, 500);
  assert.equal(
    await upgraded
      .prepare("SELECT * FROM creators WHERE owner='organizer'")
      .first(),
    null,
  );
  await upgraded.exec("DROP TRIGGER fail_first");
  const posts = await Promise.all(
    [first, { ...first, requestKey: crypto.randomUUID() }].map((x) =>
      api("projects", "POST", admin, x),
    ),
  );
  assert.equal(new Set(posts.map((x) => x.slug)).size, 2);
  await api("projects/" + posts[0].slug + "/feature", "PUT", admin, {}, 404);
  const organizer = (await api("session", "GET", admin)).creatorId;
  assert.notEqual(organizer, self);
  assert.deepEqual(
    (await api("creators/" + organizer)).items.map((x) => x.id).sort(),
    posts.map((x) => x.id).sort(),
  );
  assert.deepEqual(await api("projects", "POST", admin, first), posts[0]);
  console.log(
    "Creator first-post rollback, concurrent distinct publications and replay OK",
  );
  // Reconstruct the populated 0001 + 0002 schema before replaying startup.
  await upgraded.exec("DROP TABLE creators");
  await upgraded.exec("DROP INDEX projects_by_creator");
  await upgraded.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<49) INSERT INTO projects SELECT printf('work-%02d',i),'user_private',i,'',CASE i WHEN 1 THEN 'Sample' WHEN 2 THEN 'secret@example.org' WHEN 3 THEN 'user_private' ELSE 'Earlier' END,'Work','apps','/art/saku.webp','Built','Codex','','','',1,NULL FROM n",
  );
  await upgraded.exec(
    "UPDATE projects SET featured=1,category='games' WHERE id='work-01'",
  );
  await upgraded.exec("INSERT INTO votes VALUES('work-01','maker')");
  const snapshot = async () =>
    Promise.all(
      ["projects", "photos", "votes", "media"].map(
        async (table) =>
          (
            await server.db
              .prepare("SELECT * FROM " + table + " ORDER BY 1,2")
              .all()
          ).results,
      ),
    );
  const before = await snapshot();
  await upgraded.exec("DROP TABLE project_edits");
  // Recreate the previous synthetic credits. Only those two rows should change on upgrade.
  await upgraded.exec(
    "UPDATE projects SET owner=id,requestKey='',maker=CASE id WHEN 'demo-site' THEN 'Arif Pratama' ELSE 'Raka Aditya' END WHERE id IN ('demo-site','demo-motion')",
  );
  await server.mf.dispose();
  server = await start({ storage });
  assert.deepEqual(await snapshot(), before);
  const lookup = async () =>
    (await server.db.prepare("SELECT * FROM creators ORDER BY owner").all())
      .results;
  const mappings = await lookup();
  await server.mf.dispose();
  server = await start({ storage });
  assert.deepEqual(await lookup(), mappings);
  const creatorId = (await api("projects/work-01")).creatorId;
  assert.notEqual(creatorId, (await api("projects/extra-1")).creatorId);
  const route = "creators/" + creatorId;
  await server.db.exec(
    "UPDATE projects SET maker='New Credit' WHERE id='work-01'",
  );
  assert.equal((await api(route + "?page=2")).creator.maker, "New Credit");
  assert.equal((await api("projects/work-01")).creatorId, creatorId);
  await server.db.exec("UPDATE projects SET maker='Sample' WHERE id='work-01'");
  const works = [];
  for (const page of [1, 2, 3, 4]) {
    const profile = await api(route + "?page=" + page + "&category=video");
    assert.deepEqual(Object.keys(profile).sort(), ["creator", "items", "more"]);
    assert.deepEqual(profile.creator, {
      creatorId,
      creatorSlug: (await api("projects/work-01")).creatorSlug,
      maker: "Sample",
    });
    assert.equal(profile.items.length, [24, 24, 1, 0][page - 1]);
    assert.equal(profile.more, page < 3);
    assert.doesNotMatch(
      JSON.stringify(profile),
      /user_private|secret@|owner|requestKey|payload|organizer|publishableKey/,
    );
    for (const work of profile.items) {
      assert.deepEqual(
        Object.keys(work).sort(),
        "category cover creatorId creatorSlug featured id maker name slug voted votes".split(
          " ",
        ),
      );
      assert.equal(work.creatorId, creatorId);
      works.push(work);
    }
  }
  assert.deepEqual(
    works.map((w) => w.id),
    Array.from(
      { length: 49 },
      (_, i) => "work-" + String(i + 1).padStart(2, "0"),
    ),
  );
  assert.equal(works[24].maker, "Earlier");
  assert.equal(works[1].maker, "Anggota Codex");
  assert.equal(works[2].maker, "Anggota Codex");
  for (const [viewer, voted] of [
    ["", 0],
    [a, 1],
    [b, 0],
  ]) {
    const item = (await api(route, "GET", viewer)).items[0];
    assert.equal(item.votes, 1);
    assert.equal(item.voted, voted);
  }
  await server.db.exec(
    "INSERT INTO creators VALUES('unpublished',lower(hex(zeroblob(16))))",
  );
  for (const id of [
    "0".repeat(32),
    "f".repeat(32),
    "bad",
    "x/y",
    "A".repeat(32),
  ])
    assert.deepEqual(await api("creators/" + id, "GET", "", undefined, 404), {
      error: "Profil tidak ditemukan.",
    });
  for (const page of ["", "-1", "0", "1.5", "10001", "1&page=2", "1e2"])
    await api(route + "?page=" + page, "GET", "", undefined, 400);
  assert.deepEqual((await api(route + "?page=10000")).items, []);
  const { portfolioQuery } = await import("../src/worker/gallery.ts");
  const plan = (
    await server.db
      .prepare("EXPLAIN QUERY PLAN " + portfolioQuery)
      .bind("", creatorId, creatorId, 0)
      .all()
  ).results
    .map((x) => x.detail)
    .join(", ");
  assert.match(plan, /projects_by_creator/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
  console.log(
    "Creator legacy upgrade/restart, privacy, viewers, 24/24/1/0, strict paths OK",
    plan,
  );
  await server.db.exec("DELETE FROM creators WHERE owner='user_private'");
  assert.equal((await api("projects/work-01")).creatorId, null);
  assert.ok(
    (await projects()).some((x) => x.id === "work-01" && x.creatorId === null),
  );
  await api(route, "GET", "", undefined, 404);

  await server.mf.dispose();
  server = await start({ local: false, storage: storage + "-normal" });
  console.log("normal ready", server.origin);
  await api("session", "POST", admin, { account: "organizer" }, 401);
  await api("projects", "POST", a, draft, 401);
  assert.deepEqual(await ids(""), []);
  for (const f of ["dist/worker.js", "dist/public/app.js"])
    assert.doesNotMatch(
      await readFile(f, "utf8"),
      /demo_session|Ayu Wibowo|demo-game/,
    );
  await server.mf.dispose();
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  // The signed fixture needs its exact origin before the worker starts.
  const socket = createServer();
  await new Promise((resolve, reject) =>
    socket.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const APP_ORIGIN = "http://127.0.0.1:" + port;
  const bindings = {
    APP_ORIGIN,
    CLERK_JWT_KEY: publicKey.export({ type: "spki", format: "pem" }),
    CLERK_SECRET_KEY: "sk_test_fixture",
    CLERK_PUBLISHABLE_KEY:
      "pk_test_" + Buffer.from("test.clerk.accounts.dev$").toString("base64"),
    ORGANIZER_IDS: "user_fixture",
  };
  server = await start({
    local: false,
    sites: true,
    port,
    storage: storage + "-auth",
    bindings,
  });
  console.log("signed ready");
  await checkPrivacy(true);
  await checkMeetup();
  await server.db.exec(
    "INSERT INTO projects VALUES ('sample','test','k','','Sample','Test','other','unused','Built','Codex','','','',9,NULL)",
  );
  await backfill(server.db);
  const sample = (await api("projects/sample")).creatorId;
  assert.equal((await api("creators/" + sample)).items[0].id, "sample");
  for (const [path, type] of Object.entries({
    "/": "text/html",
    "/creators/sample": "text/html",
    "/projects/test": "text/html",
    "/projects/sample/edit": "text/html",
    "/submit": "text/html",
    "/featured": "text/html",
    "/web.css": "text/css",
    "/style.css": "text/css",
    "/app.js": "text/javascript",
    "/favicon.svg": "image/svg+xml",
    "/favicon-32.png": "image/png",
    "/apple-touch-icon.png": "image/png",
    "/og-card.png": "image/png",
    "/events/community.webp": "image/webp",
    "/events/devday.webp": "image/webp",
    "/events/astra.webp": "image/webp",
    "/events/build-week.webp": "image/webp",
    "/events/jakarta.webp": "image/webp",
    "/dots/codex-id-dot.svg": "image/svg+xml",
    "/dots/community-dots.webp": "image/webp",
    "/dots/poster-alfred.webp": "image/webp",
    "/dots/poster-iggy.webp": "image/webp",
    "/dots/poster-felipe.webp": "image/webp",
    "/dots/poster-todd.webp": "image/webp",
  })) {
    const response = await fetch(server.origin + path);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get("content-type").startsWith(type));
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    if (type.startsWith("image/"))
      assert.equal(
        response.headers.get("cache-control"),
        "public, max-age=86400",
      );
    const contents = Buffer.from(await response.arrayBuffer());
    if (type === "text/html") {
      const html = contents.toString();
      assert.match(html, /class="dots-loader"/);
      assert.match(html, /src="\/app\.js"/);
      assert.match(html, /src="\/dots\/codex-id-dot\.svg"/);
      if (path.endsWith("/edit") || path === "/submit")
        assert.match(html, /name="robots" content="noindex/);
      else
        assert.ok(
          html.includes(
            'rel="canonical" href="https://codex-idn.faldi-id.chatgpt.site' +
              path +
              '"',
          ),
        );
    } else assert.deepEqual(contents, await readFile("dist/public" + path));
  }
  assert.equal((await fetch(server.origin + "/og-card.svg")).status, 404);
  assert.equal((await fetch(server.origin + "/dots/missing.webp")).status, 404);
  assert.equal((await fetch(server.origin + "/art/gema.webp")).status, 404);
  const jwt = (changes = {}, cat = "cl_B7d4PD111AAA") => {
    const now = Math.floor(Date.now() / 1000);
    const part = (obj) =>
      Buffer.from(JSON.stringify(obj)).toString("base64url");
    const raw =
      part({
        alg: "RS256",
        typ: "JWT",
        kid: "fixture",
        cat,
      }) +
      "." +
      part({
        azp: APP_ORIGIN,
        sid: "sess_example",
        sub: "user_fixture",
        iat: now - 10,
        exp: now + 100,
        nbf: now - 10,
        iss: "https://test.clerk.accounts.dev",
        ...changes,
      });
    return (
      raw +
      "." +
      sign("RSA-SHA256", Buffer.from(raw), privateKey).toString("base64url")
    );
  };
  // Simulate an upgrade with published creators on the signed Sites binding.
  await server.db.exec("DELETE FROM project_slugs WHERE project='sample'");
  await server.db.exec("DELETE FROM creator_slugs WHERE owner='test'");
  for (const [claims, status, processed] of [
    [{ sub: "user_other" }, 403],
    [{}, 200, 2],
    [{}, 200, 0],
  ]) {
    const result = await api("admin/backfill-slugs", "POST", "", {}, status, {
      Authorization: "Bearer " + jwt(claims),
    });
    if (status === 200) assert.equal(result.processed, processed);
  }
  assert.equal((await api("projects/test")).creatorSlug, "sample");
  console.log(
    "Signed Sites organizer backfill, non-organizer rejection and replay OK",
  );
  const staged = await api("covers", "POST", "", cover, 200, {
    "content-type": "image/webp",
    Authorization: "Bearer " + jwt(),
  });
  await server.db
    .prepare("UPDATE projects SET cover=? WHERE id='sample'")
    .bind(staged.cover)
    .run();
  assert.deepEqual(
    Buffer.from(
      await (await fetch(server.origin + staged.cover)).arrayBuffer(),
    ),
    cover,
  );
  console.log(
    "Sites module static byte parity, history, D1 and signed R2 upload/read OK",
  );
  for (const token of [
    jwt({ sts: "pending" }),
    jwt({}, "cl_B7d4PD222AAA"),
    jwt({ iss: "https://another.clerk.accounts.dev" }),
    jwt({ sub: "" }),
    jwt({ azp: undefined }),
    jwt({ exp: 1 }),
    jwt({ azp: "https://evil.example" }),
    jwt({ sid: "" }),
    jwt().slice(0, -8) + "badtoKen",
  ]) {
    await api("viewer?id=sample", "GET", "", undefined, 401, {
      Authorization: "Bearer " + token,
    });
    await api("projects/sample", "PUT", "", {}, 401, {
      Authorization: "Bearer " + token,
    });
    await api("projects/sample/vote", "PUT", "", {}, 401, {
      Authorization: "Bearer " + token,
    });
  }

  const signedEdit = {
    ...draft,
    cover: staged.cover,
    photos: [staged.cover],
    revision: 0,
    requestKey: crypto.randomUUID(),
    name: "Sunting",
  };
  await api("projects/sample", "PUT", "", signedEdit, 403, {
    Authorization: "Bearer " + jwt(),
  });
  await server.db.exec(
    "UPDATE projects SET owner='user_fixture' WHERE id='sample'",
  );
  await api("projects/sample", "PUT", "", signedEdit, 200, {
    Authorization: "Bearer " + jwt(),
  });
  assert.equal((await api("projects/sample")).name, "Sunting");
  assert.equal((await api("projects/sample")).votes, 0);
  assert.equal(
    (
      await api("projects/sample/vote", "PUT", "", {}, 200, {
        Authorization: "Bearer " + jwt(),
      })
    ).votes,
    1,
  );
  await api("projects/sample/feature", "PUT", "", {}, 403, {
    Authorization: "Bearer " + jwt({ sub: "user_member" }),
  });
  await api("projects/sample/feature", "PUT", "", {}, 200, {
    Authorization: "Bearer " + jwt(),
  });
  console.log(
    "AC3 normal build excludes demo; Clerk signature, expiration, party, issuer, pending, template, session and allowlist checked offline",
  );
} finally {
  await server.mf.dispose();
}
