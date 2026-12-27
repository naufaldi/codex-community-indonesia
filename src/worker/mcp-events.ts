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
const lifetime = 86400000,
  cache = 300000;
type Config = { db: D1Database; binding: string; key: CryptoKey };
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
export async function manage(
  env: Env,
  c: Config | undefined,
  principal: string,
  params: Record<string, unknown>,
  remove: boolean,
) {
  const { delivery, ttlMs, arguments: args } = params;
  if (
    params.name !== eventName ||
    (args !== undefined && (!object(args) || Object.keys(args).length)) ||
    !object(delivery) ||
    delivery.mode !== "webhook" ||
    !allowed(delivery.url) ||
    params.cursor != null
  )
    return;
  const id =
    "sub_" +
    (await digest([
      env.MCP_OWNER_EMAIL!.trim().toLowerCase(),
      principal,
      delivery.url,
      eventName,
      {},
    ]));
  const db = env.DB;
  if (remove) {
    await db.prepare("DELETE FROM mcp_grants WHERE id=?").bind(id).run();
    return { result: {} };
  }
  if (
    !c ||
    !validSecret(delivery.secret) ||
    (ttlMs != null &&
      (typeof ttlMs !== "number" || !Number.isSafeInteger(ttlMs) || ttlMs <= 0))
  )
    return;
  const ttl = Math.min(lifetime, ttlMs ?? lifetime);
  const now = Date.now();
  // A reservation has no delivery rights. Delete on revoke, compare a unique revision on activation.
  const [, , read] = await db.batch<Grant>([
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
    db.prepare("SELECT * FROM mcp_grants WHERE id=?").bind(id),
  ]);
  const row = read.results[0];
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

export async function publication(env: Env, project: string) {
  const c = await config(env);
  if (!c) return;
  const now = Date.now();
  return {
    enqueue: c.db
      .prepare(
        `INSERT INTO mcp_outbox(id,subscription,generation,project,created,due)
 SELECT lower(hex(randomblob(16))),id,generation,?,?,? FROM mcp_grants
 WHERE binding=? AND expires>? AND EXISTS(SELECT 1 FROM projects WHERE id=?) LIMIT 4`,
      )
      .bind(project, now, now, c.binding, now, project),
    drain: () => drain(c),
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
      `SELECT revision,sealed,expires FROM mcp_grants
 WHERE id=? AND generation=? AND binding=? AND expires>? AND EXISTS(SELECT 1 FROM projects WHERE id=?)`,
    )
    .bind(job.subscription, job.generation, c.binding, Date.now(), job.project)
    .first<Grant>();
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
    name: eventName,
    timestamp: new Date(job.created).toISOString(),
    data: { project_id: job.project },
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
