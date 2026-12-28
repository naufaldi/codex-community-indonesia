import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { start, backfill } from "../local/runtime.mjs";
import { slugify } from "../src/worker/slug.ts";
import { projectKey } from "../src/worker/gallery.ts";

const { db, mf, origin } = await start({ local: false });
try {
  const all = async (sql, ...args) =>
    (
      await db
        .prepare(sql)
        .bind(...args)
        .all()
    ).results;
  await db.exec("DROP TABLE media_sources");
  await db.exec("DROP TABLE project_slugs");
  await db.exec("DROP TABLE creator_slugs");
  const names = [
    "Solid Tiga",
    "Solid Tiga",
    "edit",
    "日本語",
    "a".repeat(32),
    "12345678-1234-1234-1234-123456789abc",
    "foo ".repeat(25),
    "Ruang",
  ];
  const makers = [
    "rickyraz_",
    "Rickyraz",
    "secret@example.org",
    "USER_private",
    "\u2003person4\u2003",
    "  ",
    "日本語",
    "a".repeat(32),
  ];
  for (const [i, name] of names.entries()) {
    await db
      .prepare(
        "INSERT INTO projects VALUES(?,?,?,'',?,?,'apps','art','built','codex','','','',?,NULL)",
      )
      .bind(
        i === 3 ? "ruang" : "p" + i,
        "person" + i,
        "k" + i,
        makers[i],
        name,
        i,
      )
      .run();
  }
  await db.exec(
    "INSERT INTO projects SELECT 'more-'||value,'person0','more-'||value,'','rickyraz_','Solid Tiga','apps','art','built','codex','','','',10+value,NULL FROM json_each('" +
      JSON.stringify(Array.from({ length: 130 }, (_, i) => i)) +
      "')",
  );
  await db.exec(
    "INSERT INTO creators SELECT DISTINCT owner,lower(hex(randomblob(16))) FROM (SELECT DISTINCT owner FROM projects)",
  );
  const tables = await all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  );
  const snapshot = () =>
    Promise.all(tables.map(({ name }) => all('SELECT * FROM "' + name + '"')));
  const before = await snapshot();
  const sql = (
    await Promise.all(
      ["0010_public_slugs", "0011_media_sources"].map((name) =>
        readFile("drizzle/" + name + ".sql", "utf8"),
      ),
    )
  ).join("--> statement-breakpoint");
  const migrate = async () =>
    db.batch(
      sql.split("--> statement-breakpoint").map((x) => db.prepare(x.trim())),
    );
  await migrate();
  const mappings = async () => [
    await all("SELECT * FROM project_slugs ORDER BY project"),
    await all("SELECT * FROM creator_slugs ORDER BY owner"),
  ];
  const get = async (path, method = "GET") =>
    mf.dispatchFetch(origin + path, { method, redirect: "manual" });
  for (const method of ["GET", "HEAD"])
    assert.equal((await get("/projects/p0", method)).status, 200);
  assert.deepEqual(await mappings(), [[], []]);
  await backfill(db);
  const [projects, creators] = await mappings();
  await migrate();
  await backfill(db);
  assert.deepEqual(await mappings(), [projects, creators]);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await all("PRAGMA foreign_key_check"), []);
  assert.equal(projects.length, 138);
  assert.equal(creators.length, 8);
  const slug = (id) => projects.find((p) => p.project === id).slug;
  assert.equal(slug("p0"), "solid-tiga");
  assert.equal(slug("p1"), "solid-tiga-2");
  assert.equal(slug("p7"), "ruang-2");
  assert.equal(slug("ruang"), "karya");
  assert.equal(slug("more-97"), "solid-tiga-100");
  assert.match(slug("more-129"), /^solid-tiga-[a-f0-9]{12}$/);
  for (const i of [2, 4, 5]) assert.match(slug("p" + i), /^karya-/);
  assert.deepEqual(
    creators.slice(0, 2).map((x) => x.slug),
    ["rickyraz", "rickyraz-2"],
  );
  for (const i of [2, 3, 4, 5])
    assert.match(creators[i].slug, /^anggota-codex(?:-\d+)?$/);
  for (const path of [
    "/projects/" + slug("p4"),
    "/creators/" + creators[4].slug,
    "/api/projects/p4",
    "/api/creators/" + creators[4].slug,
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.doesNotMatch(body, /person4/);
    assert.match(body, /Anggota Codex/);
  }
  assert.equal(creators[6].slug, "kreator");
  assert.equal(creators[7].slug, "kreator-" + "a".repeat(32));
  for (const { slug } of [...projects, ...creators]) {
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(slug.length <= 64);
  }
  assert.equal(slugify("Été", "karya"), "ete");
  assert.equal(slugify("", "karya"), "karya");
  // Fail even a write that restores the old value, not just snapshot differences.
  for (const table of [
    ...tables.map((t) => t.name),
    "project_slugs",
    "creator_slugs",
    "media_sources",
  ]) {
    for (const verb of ["INSERT", "UPDATE", "DELETE"]) {
      await db
        .prepare(
          `CREATE TRIGGER reject_${verb}_${table} BEFORE ${verb} ON ${table} BEGIN SELECT RAISE(ABORT,'public write'); END`,
        )
        .run();
    }
  }
  for (const method of ["GET", "HEAD"]) {
    assert.equal((await get("/projects/p0", method)).status, 301);
    assert.equal(
      (
        await get(
          "/creators/" +
            (
              await all("SELECT creatorId FROM creators WHERE owner='person0'")
            )[0].creatorId,
          method,
        )
      ).status,
      301,
    );
  }
  for (const path of [
    "/",
    "/api/projects?view=latest",
    "/sitemap.xml",
    "/llms.txt",
    "/projects/solid-tiga",
    "/creators/rickyraz",
    "/api/projects/solid-tiga",
    "/api/creators/rickyraz",
  ])
    assert.equal((await get(path)).status, 200);
  assert.deepEqual(await mappings(), [projects, creators]);
  const plan = (
    await all(
      "EXPLAIN QUERY PLAN SELECT * FROM projects WHERE id=" + projectKey,
      "solid-tiga",
      "solid-tiga",
    )
  )
    .map((x) => x.detail)
    .join(", ");
  assert.match(plan, /SEARCH project_slugs USING INDEX/);
  assert.match(plan, /SEARCH projects USING INDEX/);
  assert.doesNotMatch(plan, /TEMP B-TREE|SCAN projects/);
  console.log(
    "Slug replay, privacy, 132 duplicate titles, unchanged tables",
    tables.length,
    plan,
  );
} finally {
  await mf.dispose();
}
