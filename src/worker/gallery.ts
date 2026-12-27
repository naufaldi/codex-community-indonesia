// Legacy snapshots can contain a login identifier instead of a display name.
export const credit =
  "CASE WHEN instr(maker,'@') OR instr(lower(maker),'user_') OR trim(maker)=owner OR trim(maker)='' THEN 'Anggota Codex' ELSE maker END AS maker";
export const columns =
  "id," +
  credit +
  ",(SELECT creatorId FROM creators WHERE owner=p.owner) AS creatorId,name,category,cover,featured,(SELECT count(*) FROM votes WHERE project=p.id) AS votes,EXISTS(SELECT 1 FROM votes WHERE project=p.id AND voter=?) AS voted";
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
  " FROM projects p WHERE owner=(SELECT owner FROM creators WHERE creatorId=?) ORDER BY " +
  orders.latest +
  " LIMIT 25 OFFSET ?";
