import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { start, backfill } from "../local/runtime.mjs";

const origin = "https://codex-idn.faldi-id.chatgpt.site";
const creator = "a".repeat(32);
const empty = "b".repeat(32);
const cover = "/api/covers/12345678-1234-1234-1234-123456789abc";
const hostile =
  'Uji </title></script><img src=x onerror=1> "$&$1' +
  "$" +
  "'" +
  "\n] (https://evil.example)";
const privateData =
  /secret@example\.org|user_private|private-key|private-payload|private-owner|private-voter|canEdit|requestKey|voted/;

async function fixtures(db) {
  const insert = db.prepare(
    "INSERT INTO projects (id,owner,requestKey,payload,maker,name,category,cover,built,codex,tools,challenge,url,created,featured) VALUES (?, 'private-owner', ?, 'private-payload', ?, ?, 'apps', ?, ?, 'Codex membantu menguji aplikasi.', '', '', ?, ?, ?)",
  );
  await db.batch([
    db
      .prepare("INSERT INTO creators VALUES ('private-owner', ?),('unused',?)")
      .bind(creator, empty),
    insert.bind(
      "published",
      "private-key",
      "secret@example.org",
      hostile,
      cover,
      "Cerita & detail <aman>\u2028</script>",
      "https://example.org/?a=1&b=2",
      1700000000000,
      1,
    ),
    insert.bind(
      "other",
      "second",
      "user_private",
      "Karya lainnya",
      "//evil.example/bad",
      "Ringkasan",
      "javascript:alert(1)",
      1699999999999,
      null,
    ),
    db.prepare("INSERT INTO votes VALUES ('published','private-voter')"),
  ]);
}

for (const sites of [false, true]) {
  const {
    db,
    mf,
    origin: local,
  } = await start({
    local: false,
    sites,
    bindings: { APP_ORIGIN: origin },
    outboundService() {
      throw new Error("Unexpected outbound request");
    },
  });
  try {
    const send = (path, method = "GET") =>
      mf.dispatchFetch(local + path, { method });
    async function check(path, status = 200, mime = "text/html") {
      const r = await send(path);
      assert.equal(r.status, status, path);
      assert.equal(r.headers.get("content-type")?.split(";")[0], mime, path);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff", path);
      const body = await r.text();
      assert.doesNotMatch(body, privateData, path);
      if (status >= 400 || body.includes('name="robots" content="noindex')) {
        assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
        assert.equal(r.headers.get("cache-control"), "no-store");
      }
      const head = await send(path, "HEAD");
      assert.equal(head.status, status, path);
      for (const key of [
        "cache-control",
        "x-robots-tag",
        "x-frame-options",
        "referrer-policy",
      ])
        assert.equal(head.headers.get(key), r.headers.get(key), path);
      if (status === 200 && !r.headers.has("x-robots-tag"))
        assert.equal(
          r.headers.get("cache-control"),
          mime === "text/html" ? "no-cache" : "public, max-age=300",
        );
      assert.equal(
        head.headers.get("content-type"),
        r.headers.get("content-type"),
      );
      assert.equal(await head.text(), "");
      return body;
    }
    for (const path of [
      "/dots/codex-id-dot.svg",
      "/favicon.svg",
      "/favicon-32.png",
      "/apple-touch-icon.png",
      "/og-card.png",
      "/events/community.webp",
      "/style.css",
      "/app.js",
    ]) {
      const response = await send(path);
      assert.equal(response.status, 200, path);
      assert.equal(
        response.headers.get("x-content-type-options"),
        "nosniff",
        path,
      );
      assert.equal(
        response.headers.get("cache-control"),
        /\.(js|css)$/.test(path) ? "no-cache" : "public, max-age=86400",
        path,
      );
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        await readFile("dist/public" + path),
      );
      const head = await send(path, "HEAD");
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");
      const post = await send(path, "POST");
      assert.equal(post.status, 405, path);
      assert.equal(post.headers.get("allow"), "GET, HEAD", path);
    }
    const image = await send("/og-card.png");
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type")?.split(";")[0], "image/png");
    const png = Buffer.from(await image.arrayBuffer());
    assert.ok(png.length < 150 * 1024);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    await fixtures(db);
    await check("/projects/other");
    await check("/creators/" + creator);
    await backfill(db);
    for (const method of ["GET", "HEAD"]) {
      for (const [from, to] of [
        ["/projects/other?utm_source=ignore", "/projects/karya-lainnya"],
        [
          "/creators/" + creator + "?page=2&utm_source=ignore",
          "/creators/anggota-codex?page=2",
        ],
        ["/creators/" + creator + "?page=10001", "/creators/anggota-codex"],
      ]) {
        const res = await mf.dispatchFetch(local + from, {
          method,
          redirect: "manual",
        });
        assert.equal(res.status, 301, from);
        assert.equal(res.headers.get("location"), to);
      }
    }
    for (const path of [
      "/",
      "/featured",
      "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example",
      "/projects/karya-lainnya",
      "/creators/anggota-codex",
      "/meetup",
      "/privasi",
    ]) {
      const html = await check(path + "?utm_source=ignore");
      assert.ok(
        html.includes('<link rel="canonical" href="' + origin + path + '">'),
        path,
      );
      assert.equal(html.match(/<title>/g)?.length, 1);
      assert.equal(html.match(/name="description"/g)?.length, 1);
      assert.doesNotMatch(
        html,
        /utm_source|<img src=x|javascript:alert|<aman>/,
      );
      assert.match(html, /<h1\b/);
      const meta = Object.fromEntries(
        [
          ...html.matchAll(
            /<meta (?:property|name)="([^"]+)" content="([^"]*)">/g,
          ),
        ].map(([, k, v]) => [k, v]),
      );
      for (const key of [
        "og:type",
        "og:site_name",
        "og:title",
        "og:description",
        "og:image:alt",
        "twitter:title",
        "twitter:description",
      ])
        assert.ok(meta[key], path + " " + key);
      assert.equal(meta["og:locale"], "id_ID");
      assert.equal(meta["og:url"], origin + path);
      assert.equal(
        meta["og:image"],
        origin +
          (path ===
          "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example"
            ? cover
            : "/og-card.png"),
      );
      if (
        path !==
        "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example"
      ) {
        assert.equal(meta["og:image:type"], "image/png");
        assert.equal(meta["og:image:width"], "1200");
        assert.equal(meta["og:image:height"], "630");
      } else assert.equal(meta["og:image:width"], undefined);
      assert.equal(meta["twitter:image"], meta["og:image"]);
      assert.equal(meta["twitter:card"], "summary_large_image");
      assert.equal(meta["twitter:title"], meta["og:title"]);
      assert.equal(meta.description, meta["og:description"]);
      assert.equal(meta.description, meta["twitter:description"]);
      if (path === "/privasi") {
        assert.doesNotMatch(html, /<script|app\.js|__clerk|\/api\//);
        assert.match(html, /Permintaan penghapusan/);
        continue;
      }
      const json = html.match(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
      )?.[1];
      assert.ok(json);
      assert.doesNotMatch(json, /[<>&\u2028\u2029]/);
      const data = JSON.parse(json);
      assert.equal(data.url, origin + path);
      if (path === "/meetup") {
        assert.match(html, /meetup-heading/);
        assert.match(html, /https:\/\/luma.com\/codex-community/);
        continue;
      }
      assert.match(html, /class="dots-loader"/);
      assert.match(html, /class="wrap ssr-content"/);
      assert.match(html, /Anggota Codex/);
      if (path !== "/projects/karya-lainnya") {
        assert.match(html, /&lt;\/script&gt;&lt;img src=x onerror=1&gt;/);
        assert.ok(html.includes("$&amp;$1$&#39;"));
        assert.match(html, /Cerita &amp; detail &lt;aman&gt;/);
      }
      if (
        path ===
        "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example"
      ) {
        assert.equal(data["@type"], "CreativeWork");
        assert.deepEqual(data.author, {
          "@type": "Person",
          name: "Anggota Codex",
        });
        assert.equal(data.name, hostile.replace("\n", " "));
        assert.ok(html.includes('href="/creators/anggota-codex"'));
        assert.ok(html.includes('href="https://example.org/?a=1&amp;b=2"'));
      } else if (path !== "/projects/karya-lainnya")
        assert.match(
          html,
          /href="\/projects\/uji-title-script-img-src-x-onerror-1-1-https-evil-example"/,
        );
      if (path === "/" || path === "/featured")
        assert.doesNotMatch(html, /Karya lainnya/);
      if (path.startsWith("/creators/"))
        assert.equal(data.mainEntity.name, "Anggota Codex");
    }
    assert.match(await check("/?view=latest"), /Karya lainnya/);
    assert.doesNotMatch(
      await check("/?category=games"),
      /href="\/projects\/uji-title-script-img-src-x-onerror-1-1-https-evil-example"/,
    );
    assert.match(await check("/?view=popular"), /Karya lainnya/);
    assert.doesNotMatch(await check("/featured?view=latest"), /Karya lainnya/);
    assert.match(await check("/meetup/"), /meetup-heading/);
    for (const [status, paths] of [
      [
        404,
        [
          "/projects/missing",
          "/creators/" + empty,
          "/creators/" + "c".repeat(32),
          "/absent",
          "/index.html",
          "/meetup.html",
          "/privasi.html",
          "/og-card.svg",
        ],
      ],
      [200, ["/submit", "/projects/published/edit", "/sign-in"]],
    ]) {
      for (const path of paths) {
        const html = await check(path, status);
        assert.match(html, /name="robots" content="noindex, nofollow"/);
        assert.doesNotMatch(
          html,
          /canonical|application\/ld\+json|Cerita &amp;|Karya lainnya|Anggota Codex/,
        );
      }
    }
    const robots = await check("/robots.txt", 200, "text/plain");
    for (const prefix of [
      "/api/",
      "/__clerk",
      "/mcp",
      "/submit",
      "/sign-in",
      "/*/edit",
    ])
      assert.ok(robots.includes("Disallow: " + prefix));
    assert.ok(robots.includes("Allow: /api/covers/"));
    assert.ok(robots.includes("Sitemap: " + origin + "/sitemap.xml"));
    const xml = await check("/sitemap.xml", 200, "application/xml");
    for (const path of [
      "/",
      "/meetup",
      "/privasi",
      "/featured",
      "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example",
      "/creators/anggota-codex",
    ])
      assert.ok(xml.includes("<loc>" + origin + path + "</loc>"));
    assert.ok(!xml.includes(empty));
    assert.match(xml, /<lastmod>2023-11-14T22:13:20.000Z<\/lastmod>/);
    assert.equal(xml.match(/\/creators\//g)?.length, 1);
    const md = await check("/llms.txt", 200, "text/markdown");
    assert.equal(md, await check("/llm.txt", 200, "text/markdown"));
    assert.ok(md.includes(origin + "/meetup"));
    assert.ok(
      md.includes(
        origin +
          "/projects/uji-title-script-img-src-x-onerror-1-1-https-evil-example",
      ),
    );
    assert.ok(md.includes(origin + "/projects/karya-lainnya"));
    assert.match(md, /Anggota Codex/);
    assert.doesNotMatch(md, /<img|https:\/\/evil\.example|\n\]/);
    for (const path of [
      "/",
      "/meetup",
      "/privasi",
      "/sitemap.xml",
      "/llms.txt",
      "/robots.txt",
    ]) {
      const r = await send(path, "POST");
      assert.equal(r.status, 405, path);
      assert.equal(r.headers.get("allow"), "GET, HEAD");
    }

    await db
      .prepare(
        "WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<5001) INSERT INTO projects SELECT 'p'||n,owner,'k'||n,payload,maker,'Karya '||n,category,cover,built,codex,tools,challenge,url,created+n,n FROM projects,nums WHERE id='other'",
      )
      .run();
    for (const path of ["/", "/featured", "/creators/anggota-codex"])
      assert.equal((await check(path)).match(/<article>/g)?.length, 24);
    assert.equal(
      (await check("/llms.txt", 200, "text/markdown")).match(
        /\/projects\/p\d+\)/g,
      )?.length,
      100,
    );
    assert.equal(
      (await check("/sitemap.xml", 200, "application/xml")).match(
        /\/projects\//g,
      )?.length,
      5000,
    );

    // Break only this disposable Miniflare DB. Invalid paths must not touch it.
    await db.prepare("ALTER TABLE projects RENAME TO offline_projects").run();
    for (const path of ["/projects/%22", "/creators/%22"])
      await check(path, 404);
    assert.match(await check("/", 500), /noindex, nofollow/);
    for (const path of ["/sitemap.xml", "/llms.txt", "/llm.txt"])
      assert.doesNotMatch(
        await check(path, 503, "text/plain"),
        /SQL|D1|offline_projects/,
      );
    await check("/privasi");
    await check("/meetup");
    console.log("SEO checks passed", sites ? "Sites" : "normal");
  } finally {
    await mf.dispose();
  }
}
