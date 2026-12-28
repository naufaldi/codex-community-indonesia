// Keep this module directly importable by the Node 24 migration runner.
export function slugify(value: string, fallback: "karya" | "kreator") {
  const base =
    value
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 64)
      .replace(/^-|-$/g, "") || fallback;
  return /^(?:edit|new|submit|api|[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(
    base,
  )
    ? fallback + "-" + base
    : base;
}

// Allocate inside the writer's transaction. SQLite serializes D1 writes, so
// even simultaneous publications see earlier reservations in this statement.
// A scalar subquery that runs out of candidates fails NOT NULL and rolls back.
export function allocate(
  db: D1Database,
  kind: "project" | "creator",
  key: string,
  value: string,
  publication?: string,
) {
  const project = kind === "project";
  const table = project ? "project_slugs" : "creator_slugs";
  const column = project ? "project" : "owner";
  const name =
    !project &&
    (!value.trim() || value.trim() === key || /@|user_/i.test(value))
      ? "Anggota Codex"
      : value;
  const base = slugify(name, project ? "karya" : "kreator");
  return db
    .prepare(
      `INSERT INTO ${table}(${column},slug)
    SELECT ?1, (
      WITH RECURSIVE suffix(n,t) AS (
        VALUES(1,'') UNION ALL
        SELECT n+1, CASE WHEN n<128 THEN '-'||(n+1) ELSE '-'||lower(hex(randomblob(6))) END
        FROM suffix WHERE n<132
      ), candidates AS (
        SELECT rtrim(substr(?2,1,64-length(t)),'-')||t AS candidate FROM suffix
      )
      SELECT candidate FROM candidates
      WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE slug=candidate)
      ${project ? "AND NOT EXISTS (SELECT 1 FROM projects WHERE id=candidate)" : ""}
      LIMIT 1
    ) WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE ${column}=?1)
    AND EXISTS (SELECT 1 FROM projects WHERE id=?3)`,
    )
    .bind(key, base, publication ?? key);
}

// One bounded batch per operator request. Only published creators qualify.
// The oldest project determines precedence, the newest supplies public credit.
export async function backfillSlugs(db: D1Database) {
  const [projects, creators] = await db.batch<{
    id: string;
    owner: string;
    name: string;
  }>([
    db.prepare(`SELECT id,name FROM projects p WHERE NOT EXISTS
      (SELECT 1 FROM project_slugs WHERE project=p.id) ORDER BY created,id LIMIT 16`),
    db.prepare(`SELECT owner,min(id) AS id,(SELECT maker FROM projects q WHERE q.owner=p.owner
      ORDER BY created DESC,id LIMIT 1) AS name FROM projects p WHERE NOT EXISTS
      (SELECT 1 FROM creator_slugs WHERE owner=p.owner)
      GROUP BY owner ORDER BY min(created),owner LIMIT 16`),
  ]);
  const statements = [
    ...projects.results.map((p) => allocate(db, "project", p.id, p.name)),
    ...creators.results.map((p) =>
      allocate(db, "creator", p.owner, p.name, p.id),
    ),
  ];
  if (statements.length) await db.batch(statements);
  return statements.length;
}
