import {
  autoCoverPrefix,
  categories,
  fallbackCover,
  providerId,
} from "../shared";
import { verified, validSource } from "./provider";
import { check, image, json, metadata, Problem } from "./input";
export interface Env {
  MCP_OWNER_EMAIL?: string;
  MCP_EVENTS_KEY?: string;
  MCP_DISABLE_COVERS?: string;
  DB: D1Database;
  COVERS: R2Bucket;
  CLERK_PUBLISHABLE_KEY?: string;
  CLERK_SECRET_KEY?: string;
  CLERK_JWT_KEY?: string;
  CLERK_PROXY_URL?: string;
  CLERK_PROXY_PUBLISHABLE_KEY?: string;
  CLERK_PROXY_SECRET_KEY?: string;
  APP_ORIGIN?: string;
  ORGANIZER_IDS?: string;
}
export type User = {
  id: string;
  organizer: boolean;
  credit: () => Promise<string>;
};
type Authenticate = (r: Request, e: Env) => Promise<User | null>;
export function reply(data: unknown, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", ...headers },
  });
}
import {
  galleryQuery,
  publicKeys,
  creatorKey,
  projectKey,
  columns,
  orders,
  credit,
  portfolioQuery,
} from "./gallery";
import { allocate, backfillSlugs } from "./slug";
async function digest(bytes: Uint8Array | string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function displayName(user: User) {
  const name = (await user.credit()).trim();
  return !name || name === user.id || /@|user_/i.test(name)
    ? "Anggota Codex"
    : name;
}
async function validatePhotos(
  e: Env,
  photos: string[],
  owner: string,
  input: { fields: string[]; youtube?: string; tweet?: string },
  origin: string,
  retained: string[] = [],
) {
  const objects = await Promise.all(
    photos.map((photo) => e.COVERS.head(photo)),
  );
  check(
    objects.every(
      (obj, i) =>
        obj &&
        (retained.includes(photos[i]) || obj.customMetadata?.owner === owner),
    ),
    403,
    "Gunakan foto yang kamu unggah sendiri.",
  );
  for (const object of objects) {
    const { source, title } = object!.customMetadata ?? {};
    if (!source) continue;
    check(
      photos.length === 1 &&
        (source === "youtube:" + input.youtube ||
          source === "tweet:" + input.tweet) &&
        title === (await digest(input.fields[0])),
      400,
      "Tautan atau judul berubah. Siapkan ulang sampul.",
    );
    if (!retained.includes(object!.key))
      await verified(origin, source, { db: e.DB, owner });
  }
  check(
    new Set(objects.map((obj) => obj!.etag)).size === objects.length &&
      new Set(objects.map((obj) => obj!.customMetadata?.sha ?? obj!.etag))
        .size === objects.length,
    400,
    "Hapus foto ganda.",
  );
}
async function updateProject(r: Request, e: Env, user: User, id: string) {
  const db = e.DB;
  const [owned, list] = await db.batch<{
    slug: string | null;
    cover: string;
    revision: number;
    requestKey: string;
    digest: string;
  }>([
    db
      .prepare(
        "SELECT (SELECT slug FROM project_slugs WHERE project=p.id) AS slug,p.cover,coalesce(s.revision,0) AS revision,s.requestKey,s.digest FROM projects p LEFT JOIN project_edits s ON s.project=p.id WHERE p.id=? AND p.owner=?",
      )
      .bind(id, user.id),
    db.prepare("SELECT photo AS cover FROM photos WHERE project=?").bind(id),
  ]);
  check(
    owned.results.length,
    403,
    "Hanya pemilik yang bisa mengedit karya ini.",
  );
  const {
    revision,
    key,
    fields,
    photos,
    youtube,
    tweet,
    sources,
    payload,
    legacyPayload,
  } = await metadata(r);
  const editDigest = (receipt: string) =>
    digest(JSON.stringify([revision, receipt]));
  const hash = await editDigest(payload);
  const matches = async (stored: string) =>
    stored === hash || stored === (await editDigest(legacyPayload()));
  const current = owned.results[0];
  const conflict =
    "Karya sudah berubah. Salin perubahanmu sebelum memuat versi terbaru.";
  if (
    current.requestKey === key &&
    current.revision === revision + 1 &&
    (await matches(current.digest))
  )
    return reply({ id, slug: current.slug });
  check(
    current.revision === revision && current.requestKey !== key,
    409,
    conflict,
  );
  const attempt = crypto.randomUUID();
  const retained = (list.results.length ? list : owned).results.map(
    (x) => x.cover,
  );
  await validatePhotos(
    e,
    photos,
    user.id,
    { fields, youtube, tweet },
    new URL(r.url).origin,
    retained,
  );
  // Only this attempt can touch child rows, even on concurrent identical requests.
  const guard =
    "EXISTS (SELECT 1 FROM project_edits WHERE project=? AND attempt=?)";
  const results = await db.batch<{ digest: string }>([
    db
      .prepare(
        `INSERT INTO project_edits(project,revision,requestKey,digest,attempt)
 SELECT id,?,?,?,? FROM projects WHERE id=? AND owner=?
 AND coalesce((SELECT revision FROM project_edits WHERE project=projects.id),0)=?
 ON CONFLICT(project) DO UPDATE SET revision=excluded.revision,requestKey=excluded.requestKey,
 digest=excluded.digest,attempt=excluded.attempt WHERE project_edits.requestKey<>excluded.requestKey`,
      )
      .bind(revision + 1, key, hash, attempt, id, user.id, revision),
    db
      .prepare(
        "UPDATE projects SET name=?,category=?,cover=?,built=?,codex=?,tools=?,challenge=?,url=? WHERE id=? AND " +
          guard,
      )
      .bind(...fields, id, id, attempt),
    db
      .prepare("DELETE FROM photos WHERE project=? AND " + guard)
      .bind(id, id, attempt),
    ...photos.map((photo, i) =>
      db
        .prepare("INSERT INTO photos SELECT ?,?,? WHERE " + guard)
        .bind(id, i, photo, id, attempt),
    ),
    db
      .prepare(
        "INSERT INTO media SELECT ?,?,? WHERE " +
          guard +
          " ON CONFLICT(project) DO UPDATE SET youtube=excluded.youtube,tweet=excluded.tweet",
      )
      .bind(id, youtube ?? null, tweet ?? null, id, attempt),
    sources.length
      ? db
          .prepare(
            "INSERT INTO media_sources SELECT ?,?,? WHERE " +
              guard +
              " ON CONFLICT(project) DO UPDATE SET youtubeUrl=excluded.youtubeUrl,tweetUrl=excluded.tweetUrl",
          )
          .bind(id, ...sources, id, attempt)
      : db
          .prepare("DELETE FROM media_sources WHERE project=? AND " + guard)
          .bind(id, id, attempt),
    db
      .prepare(
        "SELECT digest FROM project_edits WHERE project=? AND requestKey=? AND revision=?",
      )
      .bind(id, key, revision + 1),
  ]);
  const committed = results.at(-1)?.results[0];
  check(committed && (await matches(committed.digest)), 409, conflict);
  return reply({ id, slug: current.slug });
}
export function api(
  authenticate: Authenticate,
  session?: (r: Request, e: Env) => Promise<Response>,
  publication?: (
    env: Env,
    id: string,
  ) => Promise<
    | {
        enqueue: D1PreparedStatement[];
        drain: () => Promise<void>;
      }
    | undefined
  >,
) {
  return {
    async fetch(r: Request, e: Env, ctx?: ExecutionContext) {
      try {
        const u = new URL(r.url),
          path = u.pathname,
          method = r.method,
          db = e.DB;
        if (method !== "GET") {
          check(
            r.headers.get("origin") === u.origin &&
              (!e.APP_ORIGIN || e.APP_ORIGIN === u.origin),
            403,
            "Asal permintaan tidak diizinkan.",
          );
          if (path === "/api/session" && session) return await session(r, e);
        }
        if (
          method === "GET" &&
          /^\/api\/covers\/(?:auto\/)?[a-f0-9-]{36}$/.test(path)
        ) {
          check(
            await db
              .prepare(
                "SELECT id FROM projects WHERE cover=? UNION ALL SELECT project FROM photos WHERE photo=?",
              )
              .bind(path, path)
              .first(),
            404,
          );
          const obj = await e.COVERS.get(path);
          check(obj, 404);
          const source = obj.customMetadata?.source;
          const thumbnail = source?.startsWith("youtube:")
            ? await verified(u.origin, source).catch(() => null)
            : null;
          if (thumbnail) void obj.body.cancel();
          return new Response(thumbnail ?? obj.body, {
            headers: {
              "Content-Type": thumbnail
                ? "image/jpeg"
                : obj.httpMetadata!.contentType!,
              "Content-Security-Policy": "default-src 'none'; sandbox",
              "X-Content-Type-Options": "nosniff",
              "Cache-Control": source
                ? "private, no-store"
                : "public,max-age=31536000,immutable",
            },
          });
        }
        const user = await authenticate(r, e);
        if (method !== "GET") check(user, 401, "Masuk untuk melanjutkan.");
        if (method === "POST" && path === "/api/admin/backfill-slugs") {
          check(user?.organizer, 403, "Hanya untuk pengelola.");
          return reply({ processed: await backfillSlugs(db) });
        }
        if (method === "GET" && path === "/api/viewer") {
          check(user, 401, "Masuk untuk melanjutkan.");
          const ids = u.searchParams.getAll("id");
          check(
            ids.length > 0 &&
              ids.length <= 24 &&
              new Set(ids).size === ids.length &&
              [...u.searchParams.keys()].every((key) => key === "id") &&
              ids.every((id) => /^[a-z0-9-]{1,64}$/.test(id)),
          );
          const { results } = await db
            .prepare(
              `SELECT id, owner=? AS canEdit,
              EXISTS(SELECT 1 FROM votes WHERE project=p.id AND voter=?) AS voted,
              (SELECT count(*) FROM votes WHERE project=p.id) AS votes
             FROM projects p WHERE id IN (${ids.map(() => "?").join(",")})`,
            )
            .bind(user.id, user.id, ...ids)
            .all();
          return reply(results);
        }
        if (method === "GET" && path === "/api/session")
          return reply({
            maker: user ? await displayName(user) : undefined,
            ...(user
              ? await db
                  .prepare(
                    "SELECT creatorId,(SELECT slug FROM creator_slugs WHERE owner=c.owner) AS creatorSlug FROM creators c WHERE owner=? AND EXISTS(SELECT 1 FROM projects WHERE owner=c.owner)",
                  )
                  .bind(user.id)
                  .first()
              : null),
            organizer: user?.organizer,
            publishableKey: e.CLERK_PUBLISHABLE_KEY,
            proxyUrl: e.CLERK_PROXY_URL,
          });
        if (method === "POST" && path === "/api/covers/preview" && user) {
          const { source } = await json(r);
          validSource(source);
          const data = await verified(u.origin, source, { db, owner: user.id });
          let binary = "";
          for (let i = 0; i < data.length; i += 8192)
            binary += String.fromCharCode(...data.subarray(i, i + 8192));
          return reply({
            source,
            thumbnail: binary
              ? "data:image/jpeg;base64," + btoa(binary)
              : undefined,
          });
        }
        if (method === "POST" && path === "/api/covers" && user) {
          const auto: Record<string, string> = {};
          if (u.searchParams.has("source")) {
            const source = u.searchParams.get("source"),
              title = u.searchParams.get("title");
            validSource(source);
            check(title && /^[0-9a-f]{64}$/.test(title));
            auto.source = source;
            auto.title = title;
          }
          const { mime, data } = await image(r);
          if (auto.source)
            await verified(u.origin, auto.source, { db, owner: user.id });
          const key = r.headers.get("Idempotency-Key") ?? crypto.randomUUID();
          check(/^[a-z0-9-]{16,64}$/i.test(key));
          const cover =
            (auto.source ? "/api/covers/auto/" : "/api/covers/") +
            (await digest(JSON.stringify([user.id, key]))).slice(0, 36);
          const sha = await digest(data);
          const created = await e.COVERS.put(cover, data, {
            onlyIf: { etagDoesNotMatch: "*" },
            httpMetadata: { contentType: mime },
            customMetadata: { owner: user.id, sha, ...auto },
          });
          if (!created) {
            const prior = (await e.COVERS.head(cover))?.customMetadata;
            check(
              prior?.owner === user.id &&
                prior.sha === sha &&
                prior.source === auto.source &&
                prior.title === auto.title,
              409,
              "Foto berubah. Pilih ulang foto.",
            );
          }
          return reply({ cover });
        }
        if (path === "/api/projects" && method === "POST" && user) {
          const {
            key,
            fields,
            photos,
            youtube,
            tweet,
            sources,
            payload,
            legacyPayload,
          } = await metadata(r);
          const matches = (stored: string) =>
            stored === payload || stored === legacyPayload();
          // An acknowledged write must remain replayable even after the provider goes offline.
          if (photos[0]?.startsWith(autoCoverPrefix)) {
            const prior = await db
              .prepare(
                "SELECT id,payload,(SELECT slug FROM project_slugs WHERE project=p.id) AS slug FROM projects p WHERE owner=? AND requestKey=?",
              )
              .bind(user.id, key)
              .first<{ id: string; slug: string | null; payload: string }>();
            if (prior && matches(prior.payload))
              return reply({ id: prior.id, slug: prior.slug });
          }
          await validatePhotos(
            e,
            photos,
            user.id,
            { fields, youtube, tweet },
            u.origin,
          );
          const id = crypto.randomUUID();
          const event = ctx && (await publication?.(e, id));
          const maker = await displayName(user);
          const [, , , , result] = await db.batch([
            db
              .prepare(
                "INSERT INTO creators(owner,creatorId) VALUES (?,lower(hex(randomblob(16)))) ON CONFLICT(owner) DO NOTHING",
              )
              .bind(user.id),
            db
              .prepare(
                "INSERT INTO projects VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(owner,requestKey) DO NOTHING",
              )
              .bind(id, user.id, key, payload, maker, ...fields, Date.now()),
            allocate(db, "project", id, fields[0]),
            allocate(db, "creator", user.id, maker, id),
            db
              .prepare(
                "SELECT id,payload,(SELECT slug FROM project_slugs WHERE project=p.id) AS slug FROM projects p WHERE owner=? AND requestKey=?",
              )
              .bind(user.id, key),
            // A conflicting request has no row with our freshly generated ID.
            ...photos.map((photo, i) =>
              db
                .prepare(
                  "INSERT INTO photos SELECT id,?,? FROM projects WHERE id=?",
                )
                .bind(i, photo, id),
            ),
            db
              .prepare(
                "INSERT INTO media SELECT id,?,? FROM projects WHERE id=?",
              )
              .bind(youtube ?? null, tweet ?? null, id),
            ...(sources.length
              ? [
                  db
                    .prepare(
                      "INSERT INTO media_sources SELECT id,?,? FROM projects WHERE id=?",
                    )
                    .bind(...sources, id),
                ]
              : []),
            ...(event?.enqueue ?? []),
          ]);
          const row = result.results[0] as {
            id: string;
            slug: string | null;
            payload: string;
          };
          check(
            matches(row.payload),
            409,
            "Versi sebelumnya sudah terbit. Periksa Latest.",
          );
          if (event && row.id === id) ctx?.waitUntil(event.drain());
          return reply({ id: row.id, slug: row.slug });
        }
        if (path === "/api/projects" && method === "GET") {
          const view = u.searchParams.get("view") ?? "featured",
            category = u.searchParams.get("category"),
            page = Number(u.searchParams.get("page") ?? 1);
          check(
            Object.hasOwn(orders, view) &&
              (!category || categories.some((c) => c === category)) &&
              Number.isInteger(page) &&
              page > 0 &&
              page <= 10000,
          );
          const { results } = await db
            .prepare(galleryQuery(view as keyof typeof orders, !!category))
            .bind(
              user?.id ?? "",
              ...(category ? [category] : []),
              (page - 1) * 24,
            )
            .all();
          return reply({
            items: results.slice(0, 24),
            more: results.length > 24,
          });
        }
        if (
          method === "GET" &&
          (path === "/api/creators" || path.startsWith("/api/creators/"))
        ) {
          const id = path.match(/^\/api\/creators\/([a-z0-9-]{1,64})$/)?.[1];
          const missing = "Profil tidak ditemukan.";
          check(id, 404, missing);
          const pages = u.searchParams.getAll("page"),
            raw = pages[0] ?? "1";
          check(
            pages.length <= 1 && /^(?:[1-9][0-9]{0,3}|10000)$/.test(raw),
            400,
            "Nomor halaman tidak valid.",
          );
          const [heading, works] = await db.batch<{
            maker: string;
            creatorId: string;
            creatorSlug: string | null;
          }>([
            db
              .prepare(
                "SELECT " +
                  credit +
                  "," +
                  publicKeys +
                  " FROM projects p WHERE owner=" +
                  creatorKey +
                  " ORDER BY " +
                  orders.latest +
                  " LIMIT 1",
              )
              .bind(id, id),
            db
              .prepare(portfolioQuery)
              .bind(user?.id ?? "", id, id, (Number(raw) - 1) * 24),
          ]);
          check(heading.results.length, 404, missing);
          return reply({
            creator: {
              creatorId: heading.results[0].creatorId,
              creatorSlug: heading.results[0].creatorSlug,
              maker: heading.results[0].maker,
            },
            items: works.results.slice(0, 24),
            more: works.results.length > 24,
          });
        }
        const match = path.match(
          /^\/api\/projects\/([a-z0-9-]{1,64})(?:\/(vote|feature))?$/,
        );
        check(match, 404, "Karya tidak ditemukan.");
        const [, id, action] = match;
        const lookup = method === "GET" ? projectKey : "?";
        const detail = db
          .prepare(
            "SELECT " +
              columns +
              ",built,codex,tools,challenge,url,owner=? AS canEdit FROM projects p WHERE id=" +
              lookup,
          )
          .bind(
            user?.id ?? "",
            user?.id ?? "",
            id,
            ...(method === "GET" ? [id] : []),
          );
        if (method === "PUT" && !action && user)
          return await updateProject(r, e, user, id);
        if (method === "GET" && !action) {
          const [project, list, links, state] = await db.batch<
            Record<string, unknown>
          >([
            detail,
            db
              .prepare(
                "SELECT photo FROM photos WHERE project=" +
                  projectKey +
                  " ORDER BY position",
              )
              .bind(id, id),
            db
              .prepare(
                "SELECT youtube,tweet,youtubeUrl,tweetUrl FROM media LEFT JOIN media_sources USING(project) WHERE project=" +
                  projectKey,
              )
              .bind(id, id),
            db
              .prepare(
                "SELECT revision FROM project_edits WHERE project=" +
                  projectKey,
              )
              .bind(id, id),
          ]);
          const row = project.results[0];
          check(row, 404, "Karya tidak ditemukan.");
          const url = String(row.url);
          return reply({
            ...row,
            canEdit: !!user && !!row.canEdit,
            revision:
              user && row.canEdit
                ? (state.results[0]?.revision ?? 0)
                : undefined,
            photos: list.results.length
              ? list.results.map((x) => x.photo)
              : row.cover === fallbackCover
                ? []
                : [row.cover],
            youtubeUrl: links.results[0]?.youtubeUrl ?? undefined,
            tweetUrl: links.results[0]?.tweetUrl ?? undefined,
            youtube: links.results[0]?.youtube ?? providerId(url, "youtube"),
            tweet: links.results[0]?.tweet ?? providerId(url, "tweet"),
          });
        }
        check(action && user && (method === "PUT" || method === "DELETE"), 405);
        const add = method === "PUT";
        if (action === "feature")
          check(user.organizer, 403, "Hanya untuk pengelola.");
        check(
          await db
            .prepare("SELECT id FROM projects WHERE id=?")
            .bind(id)
            .first(),
          404,
          "Karya tidak ditemukan.",
        );
        const write =
          action === "vote"
            ? db
                .prepare(
                  add
                    ? "INSERT INTO votes VALUES (?,?) ON CONFLICT DO NOTHING"
                    : "DELETE FROM votes WHERE project=? AND voter=?",
                )
                .bind(id, user.id)
            : db
                .prepare(
                  add
                    ? "UPDATE projects SET featured=coalesce(featured,?) WHERE id=?"
                    : "UPDATE projects SET featured=NULL WHERE id=?",
                )
                .bind(...(add ? [Date.now(), id] : [id]));
        const [, after] = await db.batch([write, detail]);
        return reply(after.results[0]);
      } catch (error) {
        if (error instanceof Problem)
          return reply({ error: error.message }, error.status);
        console.error(
          "Worker request failed",
          error instanceof Error ? error.name : "unknown",
        );
        return reply(
          { error: "Belum bisa memproses permintaan. Coba lagi." },
          500,
        );
      }
    },
  };
}
