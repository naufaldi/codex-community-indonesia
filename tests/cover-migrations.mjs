import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";

// Reproduce a populated v17 database, including a publication awaiting delivery.
// All data and grant contents are synthetic. No external service is involved.
const mf = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  script: "export default { fetch() { return new Response(null) } }",
  modules: true,
  compatibilityDate: "2026-07-01",
  d1Databases: ["DB"],
});
try {
  const db = await mf.getD1Database("DB");
  const files = (await readdir("drizzle"))
    .filter((n) => n.endsWith(".sql"))
    .sort();
  const migrate = async (from, to) => {
    for (const name of files.filter(
      (n) => +n.slice(0, 4) >= from && +n.slice(0, 4) <= to,
    )) {
      const sql = await readFile("drizzle/" + name, "utf8");
      const statements = sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim());
      if (from === 7) {
        for (const statement of statements)
          assert.match(
            statement.replace(/^--.*$/gm, "").trim(),
            /^CREATE (?:TABLE|INDEX) IF NOT EXISTS mcp_cover_/i,
          );
      }
      await db.batch(statements.map((s) => db.prepare(s)));
    }
  };
  await migrate(1, 6);
  const insert = (name, ...values) =>
    db
      .prepare(
        "INSERT INTO " +
          name +
          " VALUES (" +
          values.map(() => "?").join(",") +
          ")",
      )
      .bind(...values);
  const rows = [];
  for (let i = 0; i < 10; i++) {
    const owner = "maker-" + (i % 5),
      project = "work-" + i,
      cover = "/api/covers/" + crypto.randomUUID();
    rows.push(
      insert(
        "projects",
        project,
        owner,
        "key-" + i,
        "payload-" + i,
        "Maker " + i,
        "Work " + i,
        "sites",
        cover,
        "Summary",
        "Codex",
        "Tools",
        "Challenge",
        "https://example.org/" + i,
        100 + i,
        i < 3 ? i + 1 : null,
      ),
    );
    rows.push(
      insert(
        "media",
        project,
        i === 0 ? "123456789ab" : null,
        i === 1 ? "123" : null,
      ),
    );
    for (let j = 0; j < (i < 7 ? 3 : 2); j++)
      rows.push(
        insert(
          "photos",
          project,
          j,
          j ? "/api/covers/" + crypto.randomUUID() : cover,
        ),
      );
    if (i < 5)
      rows.push(insert("creators", owner, i.toString(16).padStart(32, "0")));
    if (i < 2) rows.push(insert("votes", project, "voter-" + i));
    if (i < 4) rows.push(insert("cover_limits", owner, 3000, 3));
  }
  rows.push(
    insert("project_edits", "work-1", 1, "key-11", "digest", "attempt"),
  );
  rows.push(
    insert(
      "mcp_grants",
      "subscription",
      "binding",
      "generation",
      "revision",
      "fixture",
      1,
      2200000000000,
      1000,
    ),
  );
  rows.push(
    insert(
      "mcp_outbox",
      "event",
      "subscription",
      "generation",
      "work-2",
      1000,
      1,
      1100,
    ),
  );
  await db.batch(rows);
  const tables = [
    "projects",
    "photos",
    "media",
    "creators",
    "votes",
    "project_edits",
    "cover_limits",
    "mcp_grants",
    "mcp_outbox",
  ];
  const snapshot = async () =>
    Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => [
          table,
          (await db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all())
            .results,
        ]),
      ),
    );
  const original = await snapshot();
  for (let pass = 1; pass <= 2; pass++) {
    await migrate(7, 8);
    assert.deepEqual(await snapshot(), original);
    assert.deepEqual(
      (await db.prepare("PRAGMA foreign_key_check").all()).results,
      [],
    );
    for (const table of ["mcp_cover_grants", "mcp_cover_requests"])
      assert.equal(
        (await db.prepare("SELECT count(*) n FROM " + table).first()).n,
        0,
      );
  }
  console.log(
    "v17 -> 0007 + 0008 and reapply: all nine original tables identical, no orphan rows or backfill.",
    Object.fromEntries(tables.map((t) => [t, original[t].length])),
  );
} finally {
  await mf.dispose();
}
