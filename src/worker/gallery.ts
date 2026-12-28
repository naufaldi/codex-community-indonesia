// Legacy snapshots can contain a login identifier instead of a display name.
// ECMAScript WhiteSpace + LineTerminator, matching String.trim() in slug allocation.
const trimmedMaker =
  "trim(maker,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))";
export const credit = `CASE WHEN instr(maker,'@') OR instr(lower(maker),'user_') OR ${trimmedMaker} IN (owner,'') THEN 'Anggota Codex' ELSE maker END AS maker`;
export const publicKeys =
  "(SELECT slug FROM project_slugs WHERE project=p.id) AS slug,(SELECT creatorId FROM creators WHERE owner=p.owner) AS creatorId,(SELECT slug FROM creator_slugs WHERE owner=p.owner) AS creatorSlug";
export const projectKey =
  "coalesce((SELECT project FROM project_slugs WHERE slug=?),?)";
export const creatorKey =
  "coalesce((SELECT owner FROM creator_slugs WHERE slug=?),(SELECT owner FROM creators WHERE creatorId=?))";
export const columns =
  "id," +
  credit +
  "," +
  publicKeys +
  ",name,category,cover,featured,(SELECT count(*) FROM votes WHERE project=p.id) AS votes,EXISTS(SELECT 1 FROM votes WHERE project=p.id AND voter=?) AS voted";
export const orders = {
  featured: "featured DESC,id",
  popular: "votes DESC,created DESC,id",
  latest: "created DESC,id",
};
export function galleryQuery(view: keyof typeof orders, filtered: boolean) {
  const conditions = [
    view === "featured" ? "featured IS NOT NULL" : "",
    filtered ? "category=?" : "",
  ].filter(Boolean);
  return (
    "SELECT " +
    columns +
    (view === "featured" ? ",substr(codex,1,180) AS codexExcerpt" : "") +
    " FROM projects p " +
    (conditions.length ? "WHERE " + conditions.join(" AND ") : "") +
    " ORDER BY " +
    orders[view] +
    " LIMIT 25 OFFSET ?"
  );
}

export const portfolioQuery =
  "SELECT " +
  columns +
  " FROM projects p WHERE owner=" +
  creatorKey +
  " ORDER BY " +
  orders.latest +
  " LIMIT 25 OFFSET ?";
