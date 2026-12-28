import type { Env } from "./api";
import { renderCover, type Direction } from "./cover-art";
import { coverEventName, coverSubscriptions, type Config } from "./mcp-events";
import { allowed, open, post, validSecret } from "./mcp-webhook";

export const privateTestTool = {
  name: "send_private_cover_test",
  description:
    "Kirim satu contoh pribadi ke Dot untuk menguji pembuatan sampul. Hanya pemilik yang bisa mengirimnya, satu kali untuk seluruh galeri. Contoh ini tidak akan terbit.",
  inputSchema: {
    type: "object",
    properties: { confirm: { type: "string", enum: ["send_once"] } },
    required: ["confirm"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
};

export const privateProject = /^private-test-[a-f0-9]{32}$/;
const active = `FROM mcp_grants g JOIN mcp_cover_grants cg ON cg.subscription=g.id
 WHERE g.binding=?1 AND g.expires>?2 AND g.sealed IS NOT NULL AND g.verified>0`;
const sole = `(SELECT count(*) ${active})=1`;
// The subscription ID binds the Sites principal and owner. Recheck the
// original generation and current authorization inside each receipt mutation.
const authorized = `expires>?2 AND ${sole} AND EXISTS(SELECT 1 ${active}
 AND g.id=?4 AND g.id=mcp_cover_test.subscription AND g.binding=mcp_cover_test.binding
 AND g.generation=mcp_cover_test.generation)`;
const live = `project=?3 AND ${authorized}`;

function result(status: string, isError = false, httpStatus?: number | null) {
  const structuredContent = { status, httpStatus };
  return {
    isError,
    structuredContent,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
  };
}

export async function sendPrivateTest(env: Env, c: Config, principal: string) {
  const ids = await coverSubscriptions(env, c, principal);
  if (ids.length !== 1) return;
  const sub = ids[0];
  const grant = await c.db
    .prepare(
      `SELECT g.revision,g.sealed,g.generation ${active} AND g.id=?3 AND ${sole}`,
    )
    .bind(c.binding, Date.now(), sub)
    .first<{ revision: string; sealed: string; generation: string }>();
  if (!grant) return;
  const receiver = await open(c.key, sub + grant.revision, grant.sealed).catch(
    () => null,
  );
  if (!receiver || !allowed(receiver.url) || !validSecret(receiver.secret))
    return;
  const id = crypto.randomUUID().replaceAll("-", "");
  const project = "private-test-" + crypto.randomUUID().replaceAll("-", "");
  const now = Date.now();
  const claim = await c.db
    .prepare(
      `INSERT INTO mcp_cover_test
    (singleton,id,project,subscription,generation,binding,dispatched,expires)
    SELECT 1,?4,?5,g.id,g.generation,g.binding,?2,?6 ${active}
    AND g.id=?3 AND g.revision=?7 AND g.generation=?8 AND ${sole}
    ON CONFLICT(singleton) DO NOTHING`,
    )
    .bind(
      c.binding,
      now,
      sub,
      id,
      project,
      now + 3600000,
      grant.revision,
      grant.generation,
    )
    .run();
  if (!claim.meta.changes) {
    const prior = await c.db
      .prepare(
        `SELECT httpStatus FROM mcp_cover_test WHERE generation=?3 AND ${authorized}`,
      )
      .bind(c.binding, Date.now(), grant.generation, sub)
      .first<{ httpStatus: number | null }>();
    return prior
      ? result("already_claimed", false, prior.httpStatus)
      : undefined;
  }
  let status: number | null = null;
  try {
    const response = await post(
      receiver,
      sub,
      id,
      {
        eventId: id,
        name: coverEventName,
        timestamp: new Date(now).toISOString(),
        data: { project_id: project, request_id: id },
        cursor: null,
      },
      AbortSignal.timeout(3000),
    );
    status = response.status;
    void response.body?.cancel();
  } catch {
    // Unknown delivery. Never retry, even after a timeout.
  }
  await c.db
    .prepare("UPDATE mcp_cover_test SET httpStatus=?,finished=? WHERE id=?")
    .bind(status, Date.now(), id)
    .run();
  const accepted = status !== null && status >= 200 && status < 300;
  return result(
    accepted
      ? "webhook_accepted"
      : status
        ? "webhook_rejected"
        : "delivery_unknown",
    !accepted,
    status,
  );
}

export async function readPrivateTest(
  env: Env,
  c: Config,
  principal: string,
  project: string,
) {
  const ids = await coverSubscriptions(env, c, principal);
  if (ids.length !== 1) return;
  const read = await c.db
    .prepare(
      `UPDATE mcp_cover_test SET readAt=coalesce(readAt,?2) WHERE ${live}`,
    )
    .bind(c.binding, Date.now(), project, ids[0])
    .run();
  if (read.meta.changes)
    return {
      id: project,
      name: "Uji pribadi · Kebun Bulan",
      category: "Game",
      built:
        "Contoh fiktif tentang kebun di bulan. Bunga biru bermekaran di antara kawah saat matahari terbit.",
    };
}

export async function renderPrivateTest(
  c: Config,
  ids: string[],
  project: string,
  id: string,
  direction: Direction,
) {
  if (ids.length !== 1) return "forbidden" as const;
  const json = JSON.stringify(direction);
  const guard = `${live} AND id=?5`;
  const params = () => [c.binding, Date.now(), project, ids[0], id];
  // Reserve the only render before doing any CPU-intensive work.
  const claim = await c.db
    .prepare(
      `UPDATE mcp_cover_test SET direction=?6 WHERE ${guard} AND direction IS NULL`,
    )
    .bind(...params(), json)
    .run();
  if (!claim.meta.changes) {
    const row = await c.db
      .prepare(`SELECT direction,rendered FROM mcp_cover_test WHERE ${guard}`)
      .bind(...params())
      .first<{ direction: string; rendered: number | null }>();
    if (!row) return "forbidden" as const;
    if (row.direction !== json) return result("conflict", true);
    return row.rendered
      ? result("private_rendered")
      : result("private_incomplete", true);
  }
  const png = await renderCover(direction);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", png));
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  const saved = await c.db
    .prepare(
      `UPDATE mcp_cover_test SET pngSha256=?6,pngBytes=?7,rendered=?2 WHERE ${guard} AND direction=?8`,
    )
    .bind(...params(), hex, png.byteLength, json)
    .run();
  return saved.meta.changes
    ? result("private_rendered")
    : ("forbidden" as const);
}
