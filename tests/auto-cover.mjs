import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { start } from "../local/runtime.mjs";
const calls = [];
let response;
const source = "tweet:2136672839336100150";
const server = await start({
  outboundService: async (req) => {
    const u = new URL(req.url);
    calls.push(u.href);
    if (response) return response(req);
    assert.equal(u.origin, "https://publish.x.com");
    assert.equal(req.headers.has("cookie"), false);
    assert.equal(req.headers.has("authorization"), false);
    assert.equal(u.searchParams.get("omit_script"), "true");
    assert.equal(
      u.searchParams.get("url"),
      "https://x.com/i/status/2136672839336100150",
    );
    return Response.json({
      type: "rich",
      provider_name: "X",
      url: "https://x.com/naufaldi/status/2136672839336100150",
      html: "<script>throw Error()</script>",
    });
  },
});
try {
  const { origin } = server;
  async function post(
    path,
    data,
    status = 200,
    account = maker,
    headers = {},
    method = "POST",
  ) {
    const r = await fetch(origin + "/api/" + path, {
      method,
      headers: {
        cookie: account,
        origin,
        "content-type": Buffer.isBuffer(data)
          ? "image/webp"
          : "application/json",
        ...headers,
      },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
    });
    assert.equal(
      r.status,
      status,
      path + " got " + r.status + " expected " + status,
    );
    return path === "session"
      ? r.headers.get("set-cookie").split(";")[0]
      : r.json();
  }
  const maker = await post("session", { account: "maker" }, 200, ""),
    member = await post("session", { account: "member" }, 200, "");
  const route = "covers/preview";
  await post(route, { source }, 401, "");
  await post(route, { source }, 403, maker, { origin: "https://example.org" });
  for (const bad of [
    "tweet:0",
    "tweet:1/../2",
    "youtube:abcdefghij@",
    "https://example.org",
    null,
    123,
  ])
    await post(route, { source: bad }, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual(await post(route, { source }), { source });
  assert.deepEqual(await post(route, { source }), { source });
  assert.equal(calls.length, 1);
  const file = await readFile("local/art/gema.webp");
  const name = "Ruang";
  const hash = Buffer.from(
    await crypto.subtle.digest("SHA-256", Buffer.from(name)),
  ).toString("hex");
  const { cover } = await post(
    "covers?source=" + source + "&title=" + hash,
    file,
  );
  assert.equal((await fetch(origin + cover)).status, 404);
  const data = {
    name,
    category: "apps",
    built: "Test",
    codex: "Test",
    url: "https://x.com/naufaldi/status/2136672839336100150",
    own: true,
    cover,
    photos: [cover],
    requestKey: crypto.randomUUID(),
  };
  for (const links of [
    { url: "https://example.org" },
    { youtube: "https://youtu.be/abcdefghijk" },
    { tweet: "https://twitter.com/maker/status/123" },
  ]) {
    const draft = {
      ...data,
      url: undefined,
      ...links,
      cover: undefined,
      photos: [],
      requestKey: crypto.randomUUID(),
    };
    const created = await post("projects", draft);
    assert.deepEqual(await post("projects", draft), created);
    const path = "projects/" + created.id;
    const detail = await (await fetch(origin + "/api/" + path)).json();
    assert.deepEqual(detail.photos, []);
    assert.equal(detail.cover, "/dots/community-dots.webp");
    assert.equal(
      (await fetch(origin + detail.cover)).headers.get("content-type"),
      "image/webp",
    );
    await post(
      path,
      {
        ...draft,
        revision: 0,
        built: "Edited",
        requestKey: crypto.randomUUID(),
      },
      200,
      maker,
      {},
      "PUT",
    );
  }
  assert.equal(calls.length, 1);
  await post(
    "projects",
    { ...data, cover: undefined, photos: [], url: "" },
    400,
  );
  console.log(
    "Link-only website, YouTube and Twitter create, replay, fallback, edit with zero provider calls OK",
  );
  await post("projects", data, 403, member);
  await post("projects", { ...data, url: "https://x.com/i/status/123" }, 400);
  await post("projects", { ...data, name: "Beda" }, 400);
  await post("projects", { ...data, own: false }, 400);
  const { id, slug } = await post("projects", data);
  assert.deepEqual(await post("projects", data), { id, slug });
  assert.equal((await fetch(origin + cover)).status, 200);
  const edit = {
    ...data,
    revision: 0,
    requestKey: crypto.randomUUID(),
    built: "Edited",
  };
  const put = (changes, status, owner) =>
    post("projects/" + id, { ...edit, ...changes }, status, owner, {}, "PUT");
  await put({}, 403, member);
  await put({ url: "https://example.org" }, 400);
  await put({}, 200);
  await put({}, 200);
  await put({ requestKey: crypto.randomUUID() }, 409);
  const row = await server.db
    .prepare("select revision from project_edits where project=?")
    .bind(id)
    .first();
  assert.equal(row.revision, 1);
  assert.equal(calls.length, 1);
  const cache = await (await server.mf.getCaches()).open("provider-v1");
  assert(await cache.delete(origin + "/thumbnail/" + source));
  response = () => new Response(null, { status: 404 });
  // A contributor can keep a previously verified automatic cover while the provider is offline.
  await put(
    { revision: 1, requestKey: crypto.randomUUID(), built: "Offline edit" },
    200,
  );
  assert.equal(calls.length, 1);
  // A lost create response can still be retried. A new write needs fresh proof.
  assert.deepEqual(await post("projects", data), { id, slug });
  await post("projects", { ...data, requestKey: crypto.randomUUID() }, 422);
  response = () =>
    new Response(null, {
      status: 302,
      headers: { location: "https://example.org/private" },
    });
  await post(route, { source }, 422);
  assert.equal(calls.length, 3);
  response = () =>
    Response.json({
      type: "rich",
      provider_name: "X",
      url: "https://x.com/i/status/22",
      html: "<b>",
    });
  await post(route, { source }, 422);
  response = () =>
    Response.json({
      error: "private",
      type: "rich",
      provider_name: "X",
      url: data.url,
      html: "<b>",
    });
  await post(route, { source }, 422);
  response = () => Response.json({ data: "a".repeat(70000) });
  await post(route, { source }, 422);
  const video = { source: "youtube:M7lc1UVf-VE" };
  const yt = {
    provider_name: "YouTube",
    type: "video",
    html: "<iframe>",
    thumbnail_width: 480,
    thumbnail_height: 360,
  };
  response = () =>
    Response.json({
      ...yt,
      thumbnail_url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    });
  await post(route, video, 422);
  const image = "https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg";
  response = (req) =>
    req.url === image
      ? new Response("broken", { headers: { "content-type": "image/jpeg" } })
      : Response.json({ ...yt, thumbnail_url: image });
  await post(route, video, 422);
  assert.equal(calls.at(-1), image);
  response = async () => {
    await new Promise((resolve) => setTimeout(resolve, 7000));
    return new Response(null, { status: 404 });
  };
  const t = performance.now();
  await post(route, { source }, 422);
  const elapsed = performance.now() - t;
  assert(elapsed >= 5000 && elapsed < 6800, "deadline " + elapsed);
  console.log("slow upstream bounded at", Math.round(elapsed), "ms");
  const before = calls.length;
  await server.db
    .prepare("UPDATE cover_limits SET minute=?,requests=12 WHERE owner='maker'")
    .bind(Math.floor(Date.now() / 60000))
    .run();
  await post(route, video, 429);
  assert.equal(calls.length, before);
  console.log(
    "expired verification, private, redirect, wrong IDs, malformed and oversized responses, rate limit OK",
  );
  console.log(
    "automatic cover ownership, source, title, consent, cache, private draft, replay and revision OK",
  );
} finally {
  await server.mf.dispose();
}
