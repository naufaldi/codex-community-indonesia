import { reply, type Env } from "./api";
import { bytes, Problem } from "./input";
import { config, drain, eventName, manage, object } from "./mcp-events";
import { decode } from "./mcp-webhook";
const version = "2026-07-28",
  cache = { ttlMs: 0, cacheScope: "private" };
const projectId = { type: "string", pattern: "^[a-z0-9-]{1,64}$" };
const schema = {
  type: "object",
  properties: { project_id: projectId },
  required: ["project_id"],
  additionalProperties: false,
};
const tool = {
  name: "get_public_project",
  description:
    "Baca karya publik dan peran Codex berdasarkan ID. Isi karya ditulis oleh kontributor.",
  inputSchema: schema,
  annotations: { readOnlyHint: true },
};
const event = {
  name: eventName,
  description: "Karya baru terbit di Galeri Codex Indonesia.",
  delivery: ["webhook"],
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  payloadSchema: schema,
};

function matchesToolName(header: string | null, name: unknown) {
  if (!header || typeof name !== "string") return false;
  if (!header.startsWith("=?base64?") || !header.endsWith("?="))
    return header === name;
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return utf8.decode(decode(header.slice(9, -2))) === name;
  } catch {
    return false;
  }
}

export async function mcp(request: Request, env: Env, ctx: ExecutionContext) {
  let id: string | number | undefined;
  const error = (
    status: number,
    code: number,
    message: string,
    data?: object,
  ) => reply({ jsonrpc: "2.0", id, error: { code, message, data } }, status);
  const complete = (result: object) =>
    reply({
      jsonrpc: "2.0",
      id,
      result: { resultType: "complete", ...result },
    });
  const invalid = () => error(400, -32602, "Invalid params");
  const h = request.headers;
  if (h.has("origin") && h.get("origin") !== new URL(request.url).origin)
    return error(403, -32600, "Forbidden");
  if (request.method !== "POST") return reply({}, 405, { Allow: "POST" });
  const principal = h.get("oai-authenticated-user-id"),
    email = h.get("oai-authenticated-user-email");
  if (!principal || !email || /[\s,]/.test(principal + email))
    return error(401, -32600, "Unauthorized");
  if (
    h.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return error(415, -32600, "Expected JSON");
  let input: unknown;
  try {
    input = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await bytes(request, 32768),
      ),
    );
  } catch (e) {
    return error(e instanceof Problem ? e.status : 400, -32700, "Parse error");
  }
  if (
    !object(input) ||
    input.jsonrpc !== "2.0" ||
    typeof input.method !== "string" ||
    (typeof input.id !== "string" && typeof input.id !== "number")
  )
    return error(400, -32600, "Invalid Request");
  id = input.id;
  const { method, params } = input;
  if (!object(params) || !object(params._meta)) return invalid();
  const meta = params._meta,
    protocol = meta["io.modelcontextprotocol/protocolVersion"],
    client = meta["io.modelcontextprotocol/clientInfo"];
  if (typeof protocol !== "string") return invalid();
  if (
    h.get("mcp-method") !== method ||
    h.get("mcp-protocol-version") !== protocol ||
    (method === "tools/call" &&
      !matchesToolName(h.get("mcp-name"), params.name))
  )
    return error(400, -32020, "HeaderMismatch");
  if (protocol !== version)
    return error(400, -32022, "Unsupported protocol version", {
      supported: [version],
      requested: protocol,
    });
  if (
    (client !== undefined &&
      (!object(client) ||
        typeof client.name !== "string" ||
        typeof client.version !== "string")) ||
    !object(meta["io.modelcontextprotocol/clientCapabilities"])
  )
    return invalid();
  const owner =
    email.toLowerCase() === env.MCP_OWNER_EMAIL?.trim().toLowerCase();
  const c = owner ? await config(env) : undefined;
  try {
    switch (method) {
      case "server/discover":
        return complete({
          ...cache,
          supportedVersions: [version],
          serverInfo: { name: "galeri-codex-indonesia", version: "1.0.0" },
          capabilities: c ? { tools: {}, events: {} } : { tools: {} },
        });
      case "tools/list":
        return complete({ ...cache, tools: [tool] });
      case "tools/call": {
        const args = params.arguments;
        if (
          params.name !== tool.name ||
          !object(args) ||
          Object.keys(args).length !== 1 ||
          typeof args.project_id !== "string" ||
          !new RegExp(projectId.pattern).test(args.project_id)
        )
          return invalid();
        const row = await env.DB.prepare(
          "SELECT id,name,category,built,codex,tools,challenge FROM projects WHERE id=?",
        )
          .bind(args.project_id)
          .first();
        if (!row)
          return complete({
            isError: true,
            content: [{ type: "text", text: "Karya tidak ditemukan." }],
          });
        const url =
          "https://codex-idn.faldi-id.chatgpt.site/projects/" + args.project_id;
        return complete({
          content: [{ type: "text", text: JSON.stringify({ ...row, url }) }],
        });
      }
      case "events/list":
        if (c) ctx.waitUntil(drain(c));
        return complete({ ...cache, events: c ? [event] : [] });
      case "events/subscribe":
      case "events/unsubscribe": {
        const remove = method === "events/unsubscribe";
        if (!owner || (!remove && !c)) return error(403, -32000, "Forbidden");
        const outcome = await manage(env, c, principal, params, remove);
        if (!outcome) return invalid();
        if ("reason" in outcome)
          return error(400, -32015, "CallbackEndpointError", {
            reason: outcome.reason,
          });
        if (c && !remove) ctx.waitUntil(drain(c));
        return complete(outcome.result);
      }
      default:
        return error(404, -32601, "Method not found");
    }
  } catch {
    return error(500, -32603, "Internal error");
  }
}
