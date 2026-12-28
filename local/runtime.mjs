import { Miniflare } from "miniflare";
import { readdir, readFile } from "node:fs/promises";
import { bundle } from "../scripts/build.mjs";
import { seed } from "./seed.mjs";
import { backfillSlugs } from "../src/worker/slug.ts";
export async function backfill(db) {
  const sql = await readFile(
    new URL("./backfill-creators.sql", import.meta.url),
    "utf8",
  );
  await db.prepare(sql).run();
  while (await backfillSlugs(db)) {
    /* drain bounded batches locally */
  }
}
export async function start({
  outboundService,
  port = 0,
  storage,
  local = true,
  bindings = {},
  sites = false,
} = {}) {
  if (sites && local) throw new Error("No demo in Sites mode");
  const dir = sites
    ? await (await import("../scripts/sites.mjs")).buildSites()
    : await bundle(local);
  const mf = new Miniflare({
    outboundService,
    host: "127.0.0.1",
    port,
    modules: true,
    scriptPath: dir + (sites ? "/server/index.js" : "/worker.js"),
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["COVERS"],
    d1Persist: storage ? storage + "/db" : false,
    r2Persist: storage ? storage + "/covers" : false,
    bindings,
    assets: sites
      ? undefined
      : {
          directory: dir + "/public",
          routerConfig: {
            has_user_worker: true,
            static_routing: { user_worker: ["/api", "/api/*"] },
          },
          assetConfig: { not_found_handling: "none" },
        },
  });
  try {
    const origin = (await mf.ready).origin;
    const db = await mf.getD1Database("DB");
    const folder = sites ? dir + "/.openai/drizzle" : "drizzle";
    for (const name of (await readdir(folder))
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      const sql = await readFile(folder + "/" + name, "utf8");
      await db.batch(
        sql.split("--> statement-breakpoint").map((s) => db.prepare(s.trim())),
      );
    }
    if (local) await seed(db);
    await backfill(db);
    return { mf, origin, db };
  } catch (e) {
    await mf.dispose();
    throw e;
  }
}
