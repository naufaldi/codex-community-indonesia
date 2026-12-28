import { autoCoverPrefix, fallbackCover } from "../shared";
import type { Env } from "./api";
import {
  allowed,
  decode,
  digest,
  open,
  post,
  seal,
  validSecret,
  verify,
  type Receiver,
} from "./mcp-webhook";

export const eventName = "project.published";
export const coverEventName = "project.cover_requested";
const lifetime = 86400000,
  cache = 300000;
export type Config = {
  covers: boolean;
  db: D1Database;
  binding: string;
  key: CryptoKey;
};
type Grant = {
  id: string;
  binding: string;
  generation: string;
  revision: string;
  sealed: string | null;
  expires: number;
  verified: number;
};
export async function config(env: Env): Promise<Config | undefined> {
  const owner = env.MCP_OWNER_EMAIL?.trim().toLowerCase();
  if (!owner || !env.MCP_EVENTS_KEY) return;
  try {
    const raw = decode(env.MCP_EVENTS_KEY);
    if (raw.length !== 32) return;
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
    return {
      covers: env.MCP_DISABLE_COVERS !== "1",
      db: env.DB,
      binding: await digest(["v1", owner, env.MCP_EVENTS_KEY]),
      key,
    };
  } catch {
    return;
  }
}
export function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function subscriptionId(
  env: Env,
  principal: string,
  url: string,
  name: string,
) {
  return digest([
    env.MCP_OWNER_EMAIL!.trim().toLowerCase(),
    principal,
    url,
    name,
    {},
  ]).then((hash) => "sub_" + hash);
}

// Recompute the original principal binding, including grants issued before 0008.
export async function coverSubscriptions(
  env: Env,
  c: Config,
  principal: string,
) {
  if (!c.covers) return [];
  const { results } = await c.db
    .prepare(
      `SELECT g.* FROM mcp_grants g
    JOIN mcp_cover_grants cg ON cg.subscription=g.id
    WHERE g.binding=? AND g.expires>? LIMIT 4`,
    )
    .bind(c.binding, Date.now())
    .all<Grant>();
  const matches: string[] = [];
  for (const row of results) {
    if (!row.sealed) continue;
    const receiver = await open(c.key, row.id + row.revision, row.sealed).catch(
      () => null,
    );
    if (
      receiver &&
      allowed(receiver.url) &&
      row.id ===
        (await subscriptionId(env, principal, receiver.url, coverEventName))
    )
      matches.push(row.id);
  }
  return matches;
}

export async function manage(
  env: Env,
  c: Config | undefined,
  principal: string,
  params: Record<string, unknown>,
  remove: boolean,
) {
  const { delivery, ttlMs, arguments: args } = params;
  if (
    (params.name !== eventName && params.name !== coverEventName) ||
    (args !== undefined && (!object(args) || Object.keys(args).length)) ||
    !object(delivery) ||
    delivery.mode !== "webhook" ||
    !allowed(delivery.url) ||
    params.cursor != null
  )
    return;
  const id = await subscriptionId(env, principal, delivery.url, params.name);
  const db = env.DB;
  if (remove) {
    await db.prepare("DELETE FROM mcp_grants WHERE id=?").bind(id).run();
    return { result: {} };
  }
  if (
    !c ||
    (!c.covers && params.name === coverEventName) ||
    !validSecret(delivery.secret) ||
    (ttlMs != null &&
      (typeof ttlMs !== "number" || !Number.isSafeInteger(ttlMs) || ttlMs <= 0))
  )
    return;
  const ttl = Math.min(lifetime, ttlMs ?? lifetime);
  const now = Date.now();
  // A reservation has no delivery rights. Delete on revoke, compare a unique revision on activation.
  const reservations = await db.batch<Grant>([
    db
      .prepare(
        "DELETE FROM mcp_grants WHERE (expires<=? OR binding<>?) AND reserved<?",
      )
      .bind(now, c.binding, now - 30000),
    db
      .prepare(
        `INSERT INTO mcp_grants(id,binding,generation,revision,reserved)
 VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET reserved=excluded.reserved`,
      )
      .bind(id, c.binding, crypto.randomUUID(), crypto.randomUUID(), now),
    ...(params.name === coverEventName
      ? [
          db
            .prepare(
              "INSERT OR IGNORE INTO mcp_cover_grants(subscription) VALUES(?)",
            )
            .bind(id),
        ]
      : []),
    db.prepare("SELECT * FROM mcp_grants WHERE id=?").bind(id),
  ]);
  const row = reservations.at(-1)!.results[0];
  const active = row.expires > now && row.binding === c.binding;
  const receiver: Receiver = { url: delivery.url, secret: delivery.secret };
  const old =
    active && row.sealed
      ? await open(c.key, id + row.revision, row.sealed)
      : undefined;
  const cached = old?.secret === receiver.secret && row.verified + cache > now;
  if (!cached) {
    const reason = await verify(receiver, id);
    if (reason) {
      await db
        .prepare(
          "DELETE FROM mcp_grants WHERE id=? AND revision=? AND expires=0",
        )
        .bind(id, row.revision)
        .run();
      return { reason };
    }
  }
  const time = Date.now(),
    expires = time + ttl,
    revision = crypto.randomUUID();
  const continuous = active && row.expires > time;
  if (continuous && old) {
    if (old.secret !== receiver.secret) {
      receiver.previous = old.secret;
      receiver.until = time + 60000;
    } else if (old.until && old.until > time) {
      receiver.previous = old.previous;
      receiver.until = old.until;
    }
  }
  const sealed = await seal(c.key, id + revision, receiver);
  const result = await db
    .prepare(
      `UPDATE mcp_grants SET binding=?,generation=?,revision=?,sealed=?,verified=?,expires=?
 WHERE id=? AND revision=? AND ( (binding=? AND expires>?) OR
 (SELECT count(*) FROM mcp_grants WHERE binding=? AND expires>?)<4)`,
    )
    .bind(
      c.binding,
      continuous ? row.generation : crypto.randomUUID(),
      revision,
      sealed,
      cached ? row.verified : time,
      expires,
      id,
      row.revision,
      c.binding,
      time,
      c.binding,
      time,
    )
    .run();
  if (!result.meta.changes) {
    await db
      .prepare("DELETE FROM mcp_grants WHERE id=? AND revision=? AND expires=0")
      .bind(id, row.revision)
      .run();
    // An identical concurrent refresh may have already won. Never restore a deleted grant.
    const winner = await db
      .prepare(
        "SELECT * FROM mcp_grants WHERE id=? AND binding=? AND expires>?",
      )
      .bind(id, c.binding, time)
      .first<Grant>();
    if (
      !winner?.sealed ||
      winner.expires > Date.now() + ttl ||
      (await open(c.key, id + winner.revision, winner.sealed)).secret !==
        receiver.secret
    )
      return { reason: "conflict" };
    return grant(id, winner.expires);
  }
  return grant(id, expires);
}
function grant(id: string, expires: number) {
  return {
    result: {
      id,
      refreshBefore: new Date(expires).toISOString(),
      cursor: null,
      truncated: false,
    },
  };
}

// Only freshly validated submissions reach publication. Pin their exact HTTPS
// URL and creator, and reject even a no-op edit (revision zero has no row).
const eligible = `NOT EXISTS(SELECT 1 FROM project_edits WHERE project=p.id)
 AND lower(substr(p.url,1,8))='https://'
 AND ((p.cover='${fallbackCover}' AND NOT EXISTS(SELECT 1 FROM photos WHERE project=p.id))
 OR (p.cover GLOB '${autoCoverPrefix}*'
 AND EXISTS(SELECT 1 FROM photos WHERE project=p.id AND position=0 AND photo=p.cover)
 AND NOT EXISTS(SELECT 1 FROM photos WHERE project=p.id AND position<>0)))`;
export const unchanged = `p.owner=r.owner AND p.cover=r.original AND p.url=r.url
 AND r.revision=0 AND ${eligible}`;

export async function publication(env: Env, project: string) {
  const c = await config(env);
  if (!c) return;
  const now = Date.now();
  return {
    enqueue: [
      c.db
        .prepare(
          `INSERT INTO mcp_outbox(id,subscription,generation,project,created,due)
 SELECT lower(hex(randomblob(16))),g.id,g.generation,p.id,?,?
 FROM mcp_grants g JOIN projects p ON p.id=?
 LEFT JOIN mcp_cover_grants cg ON cg.subscription=g.id
 WHERE g.binding=? AND g.expires>?
 AND (cg.subscription IS NULL OR (? AND ${eligible}
 AND (SELECT count(*) FROM (SELECT 1 FROM mcp_cover_requests WHERE expires>? LIMIT 1024))<=1020)) LIMIT 4`,
        )
        .bind(now, now, project, c.binding, now, Number(c.covers), now),
      c.db
        .prepare(
          `INSERT INTO mcp_cover_requests(id,project,subscription,generation,binding,owner,original,url,expires)
 SELECT o.id,o.project,o.subscription,o.generation,?,p.owner,p.cover,p.url,?
 FROM mcp_outbox o JOIN mcp_cover_grants cg ON cg.subscription=o.subscription
 JOIN projects p ON p.id=o.project WHERE o.project=?`,
        )
        .bind(c.binding, now + lifetime, project),
    ],
    drain: async () => {
      await drain(c);
      if (c.covers)
        await prune(env).catch(() =>
          console.error("MCP cover cleanup interrupted"),
        );
    },
  };
}

type Job = {
  id: string;
  subscription: string;
  generation: string;
  project: string;
  created: number;
  attempts: number;
};
async function deliver(c: Config, job: Job) {
  const { db } = c;
  const finish = async () => {
    await db
      .prepare("DELETE FROM mcp_outbox WHERE id=? AND attempts=?")
      .bind(job.id, job.attempts)
      .run();
  };
  // The claim's due time is also its lease. A crash after the third claim cannot cause a fourth send.
  if (job.attempts > 3) return finish();
  const live = await db
    .prepare(
      `SELECT g.revision,g.sealed,g.expires,cg.subscription AS coverGrant FROM mcp_grants g
 LEFT JOIN mcp_cover_grants cg ON cg.subscription=g.id
 WHERE g.id=? AND g.generation=? AND g.binding=? AND g.expires>?
 AND EXISTS(SELECT 1 FROM projects p WHERE p.id=? AND
 (cg.subscription IS NULL OR (? AND EXISTS(
 SELECT 1 FROM mcp_cover_requests r WHERE r.id=? AND r.project=p.id AND r.subscription=g.id
 AND r.generation=g.generation AND r.binding=g.binding AND r.expires>? AND r.state='pending' AND ${unchanged}))))`,
    )
    .bind(
      job.subscription,
      job.generation,
      c.binding,
      Date.now(),
      job.project,
      Number(c.covers),
      job.id,
      Date.now(),
    )
    .first<Grant & { coverGrant: string | null }>();
  if (!live?.sealed) return finish();
  const receiver = await open(
    c.key,
    job.subscription + live.revision,
    live.sealed,
  ).catch(() => null);
  if (!receiver || live.expires <= Date.now() || !allowed(receiver.url))
    return finish();
  const event = {
    eventId: job.id,
    name: live.coverGrant ? coverEventName : eventName,
    timestamp: new Date(job.created).toISOString(),
    data: live.coverGrant
      ? { project_id: job.project, request_id: job.id }
      : { project_id: job.project },
    cursor: null,
  };
  let response: Response | undefined;
  try {
    response = await post(
      receiver,
      job.subscription,
      job.id,
      event,
      AbortSignal.timeout(3000),
    );
    void response.body?.cancel();
  } catch {}
  const status = response?.status;
  if (status && [401, 403, 410].includes(status)) {
    await db
      .prepare("DELETE FROM mcp_grants WHERE id=? AND generation=?")
      .bind(job.subscription, job.generation)
      .run();
    return finish();
  }
  if (
    job.attempts >= 3 ||
    (status && status !== 408 && status !== 429 && status < 500)
  )
    return finish();
  const after = response?.headers.get("retry-after") ?? "";
  const retry = /^\d+$/.test(after)
    ? Number(after) * 1000
    : Date.parse(after) - Date.now();
  const delay = Math.max(
    1000 * 2 ** (job.attempts - 1) + Math.floor(Math.random() * 250),
    retry || 0,
  );
  if (Date.now() + delay >= live.expires) return finish();
  await db
    .prepare("UPDATE mcp_outbox SET due=? WHERE id=? AND attempts=?")
    .bind(Date.now() + delay, job.id, job.attempts)
    .run();
  return delay;
}

export async function drain(c: Config) {
  const until = Date.now() + 20000;
  try {
    for (let round = 0; round < 3 && Date.now() + 3000 < until; round++) {
      const { results } = await c.db
        .prepare(
          `UPDATE mcp_outbox SET attempts=attempts+1,due=?
 WHERE id IN (SELECT id FROM mcp_outbox WHERE due<=? ORDER BY due LIMIT 4) RETURNING *`,
        )
        .bind(Date.now() + 30000, Date.now())
        .all<Job>();
      if (!results.length) return;
      const outcomes = await Promise.all(results.map((job) => deliver(c, job)));
      const delay = Math.max(...outcomes.map((n) => (n && n < 4000 ? n : 0)));
      if (!delay || round === 2 || Date.now() + delay + 3000 >= until) return;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  } catch {
    console.error("MCP delivery interrupted");
  }
}

// Expired requests can never commit. Allow late uploads a grace period and
// keep their ledger rows until cleanup succeeds, even after grant revocation.
async function prune(env: Env) {
  const cutoff = Date.now() - 3600000;
  const { results } = await env.DB.prepare(
    `SELECT id,objectKey,state FROM mcp_cover_requests
    WHERE expires<? ORDER BY expires LIMIT 8`,
  )
    .bind(cutoff)
    .all<{ id: string; objectKey: string | null; state: string }>();
  for (const { id, objectKey, state } of results) {
    if (
      objectKey &&
      state !== "applied" &&
      !(await env.DB.prepare(
        "SELECT id FROM projects WHERE cover=? UNION ALL SELECT project FROM photos WHERE photo=?",
      )
        .bind(objectKey, objectKey)
        .first())
    ) {
      const obj = await env.COVERS.head(objectKey);
      if (obj?.customMetadata?.generatedRequest === id)
        await env.COVERS.delete(objectKey);
    }
    await env.DB.prepare(
      "DELETE FROM mcp_cover_requests WHERE id=? AND expires<?",
    )
      .bind(id, cutoff)
      .run();
  }
}
