import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  sign,
  randomBytes,
  createHmac,
} from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { start, backfill } from "../local/runtime.mjs";
import { seed } from "../local/seed.mjs";

const storage = await mkdtemp(join(tmpdir(), "gallery-mcp-"));
const site = "https://codex-idn.faldi-id.chatgpt.site";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const key = () => randomBytes(32).toString("base64");
const bindings = {
  APP_ORIGIN: site,
  CLERK_PUBLISHABLE_KEY: "pk_test_" + btoa("stub.invalid$"),
  CLERK_SECRET_KEY: "sk_test_fixture",
  CLERK_JWT_KEY: publicKey.export({ type: "spki", format: "pem" }),
  ORGANIZER_IDS: "user_curator",
  MCP_OWNER_EMAIL: "owner@example.invalid",
  MCP_EVENTS_KEY: key(),
};
const version = "2026-07-28",
  uid = "oai-authenticated-user-id",
  email = "oai-authenticated-user-email";
const prefix = "https://connectors.api.openai.com/webhook/mcp-events/";
const url = prefix + "a".repeat(32),
  secret = "whsec_" + key();
const sub = {
  name: "project.published",
  arguments: {},
  delivery: { mode: "webhook", url, secret },
  cursor: null,
};
const calls = [],
  unexpected = [];
let receive = ({ challenge }) => Response.json({ challenge });
async function outboundService(r) {
  if (
    r.url === "https://api.clerk.com/v1/users/user_fixture" &&
    r.method === "GET"
  )
    return Response.json({
      object: "user",
      id: "user_fixture",
      first_name: "Fixture",
    });
  if (![url, prefix + "b".repeat(32)].includes(r.url) || r.method !== "POST") {
    unexpected.push("unexpected outbound");
    return new Response(null, { status: 403 });
  }
  const raw = await r.text(),
    body = JSON.parse(raw);
  calls.push({ raw, body, h: r.headers, time: Date.now() });
  return receive(body);
}
let mf, db;
async function restart(overrides = {}) {
  await mf?.dispose();
  ({ mf, db } = await start({
    sites: true,
    local: false,
    bindings: { ...bindings, ...overrides },
    storage,
    outboundService,
  }));
}
async function rpc(method, params = {}, status = 200, headers = {}, raw) {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientInfo": { name: "fixture", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const res = await mf.dispatchFetch(site + "/mcp", {
    method: "POST",
    headers: {
      [uid]: "principal",
      [email]: bindings.MCP_OWNER_EMAIL,
      "content-type": "application/json",
      "mcp-protocol-version": version,
      "mcp-method": method,
      ...(method === "tools/call" ? { "mcp-name": params.name } : {}),
      ...headers,
    },
    body:
      raw ??
      JSON.stringify({
        jsonrpc: "2.0",
        method,
        id: "fixture",
        params: { _meta, ...params },
      }),
  });
  assert.equal(res.status, status, method + " status " + res.status);
  assert.match(res.headers.get("cache-control"), /no-store/);
  const text = await res.text();
  assert.doesNotMatch(
    text,
    /user_fixture|whsec_|@example|SQLITE|requestKey|connectors\.api/,
  );
  const data = JSON.parse(text);
  if (!raw && status !== 403 && status !== 401)
    assert.equal(data.id, "fixture");
  if (status === 200) assert.equal(data.result?.resultType, "complete");
  else assert.ok(data.error);
  return data.result ?? data.error;
}
const first = (sql) => db.prepare(sql).first();
const count = async (table) =>
  (await first("SELECT count(*) n FROM " + table)).n;
const active = () => first("SELECT * FROM mcp_grants WHERE expires>0");
const pending = () => count("mcp_outbox");
const events = () => calls.filter((x) => x.body.eventId);
const echo = ({ challenge }) => Response.json({ challenge });
async function wait(check, limit = 6500) {
  const end = Date.now() + limit;
  while (!(await check())) {
    if (Date.now() > end) throw Error("timeout " + check);
    await sleep(25);
  }
}
function valid({ raw, h, time }, s) {
  const ts = h.get("webhook-timestamp"),
    id = h.get("webhook-id");
  const mac = createHmac("sha256", Buffer.from(s.slice(6), "base64"))
    .update(id + "." + ts + "." + raw)
    .digest("base64");
  return (
    Math.abs(+ts - time / 1000) < 300 &&
    h
      .get("webhook-signature")
      .split(" ")
      .includes("v1," + mac)
  );
}
function checkSignature(call, id, s) {
  assert.equal(call.h.get("x-mcp-subscription-id"), id);
  assert.equal(call.h.get("content-type"), "application/json");
  assert.equal(call.h.has("authorization"), false);
  assert.equal(call.h.has("cookie"), false);
  assert.ok(valid(call, s));
  assert.ok(!valid({ ...call, raw: call.raw + " " }, s));
  assert.ok(!valid({ ...call, time: call.time + 400000 }, s));
  assert.ok(!valid(call, "whsec_" + key()));
}
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const part = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const raw =
    part({ alg: "RS256", typ: "JWT", kid: "fixture", cat: "cl_B7d4PD111AAA" }) +
    "." +
    part({
      sub,
      azp: site,
      sid: "sess_example",
      iat: now - 10,
      exp: now + 100,
      nbf: now - 10,
      iss: "https://stub.invalid",
    });
  return (
    raw +
    "." +
    sign("RSA-SHA256", Buffer.from(raw), privateKey).toString("base64url")
  );
}
async function api(
  path,
  body,
  method = "POST",
  status = 200,
  user = "user_fixture",
) {
  const binary = Buffer.isBuffer(body);
  const res = await mf.dispatchFetch(site + "/api/" + path, {
    method,
    headers: {
      origin: site,
      ...(user ? { authorization: "Bearer " + jwt(user) } : {}),
      "content-type": binary ? "image/webp" : "application/json",
    },
    body: binary ? body : JSON.stringify(body),
  });
  const data = await res.json();
  assert.equal(res.status, status, path + " " + res.status + " " + data.error);
  return data;
}
const subscribe = (params = sub, status = 200, headers) =>
  rpc("events/subscribe", params, status, headers);
const remove = (target = url, headers, status = 200) =>
  rpc(
    "events/unsubscribe",
    { name: sub.name, delivery: { mode: "webhook", url: target } },
    status,
    headers,
  );
const lookup = (project_id) =>
  rpc("tools/call", { name: "get_public_project", arguments: { project_id } });
async function snapshot() {
  const tables = await Promise.all(
    ["projects", "media", "creators", "votes", "photos", "project_edits"].map(
      async (table) =>
        (await db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all())
          .results,
    ),
  );
  const gallery = await Promise.all(
    ["latest", "popular", "featured"].map(async (view) =>
      (await mf.dispatchFetch(site + "/api/projects?view=" + view)).json(),
    ),
  );
  assert.equal(gallery[0].items.length, 6);
  return { tables, gallery };
}
try {
  await restart();
  assert.deepEqual((await rpc("server/discover")).capabilities, {
    tools: {},
    events: {},
  });
  assert.deepEqual(
    JSON.parse(await readFile("dist/.openai/hosting.json", "utf8"))
      .capabilities,
    ["mcp"],
  );
  assert.doesNotMatch(
    await readFile("dist/worker.js", "utf8"),
    /events\/subscribe|mcp_outbox/,
  );
  await db.exec("DROP TABLE mcp_outbox; DROP TABLE mcp_grants");
  await seed(db);
  await backfill(db);
  const before = await snapshot();
  await restart();
  assert.deepEqual(await snapshot(), before);
  assert.equal(await pending(), 0);
  const member = { [email]: "other@example.invalid", [uid]: "other" };
  for (const headers of [
    { [uid]: "" },
    { [email]: "" },
    { [uid]: "one, two" },
    { [email]: "one,two" },
  ])
    await rpc("server/discover", {}, 401, headers);
  assert.equal((await mf.dispatchFetch(site + "/mcp")).status, 405);
  await rpc("tools/list", {}, 403, { origin: "https://evil.invalid" });
  await rpc("tools/list", {}, 415, { "content-type": "text/plain" }, "{}");
  for (const [raw, status] of [
    ["{", 400],
    ["[]", 400],
    ["x".repeat(33000), 413],
  ])
    await rpc("tools/list", {}, status, {}, raw);
  assert.equal(
    (await rpc("tools/list", {}, 400, { "mcp-method": "events/list" })).code,
    -32020,
  );
  assert.equal((await rpc("unknown", {}, 404)).code, -32601);
  const tools = await rpc("tools/list", {}, 200, member);
  assert.deepEqual(
    tools.tools.map((t) => [t.name, t.annotations.readOnlyHint]),
    [["get_public_project", true]],
  );
  const minimalMeta = {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  assert.deepEqual(
    await rpc("tools/list", { _meta: minimalMeta }, 200, member),
    tools,
  );
  for (const bad of [
    { ...minimalMeta, "io.modelcontextprotocol/clientInfo": null },
    { ...minimalMeta, "io.modelcontextprotocol/clientCapabilities": null },
  ]) {
    assert.equal(
      (await rpc("server/discover", { _meta: bad }, 400)).code,
      -32602,
    );
  }
  const encoded = (s) => "=?base64?" + btoa(s) + "?=";
  const call = {
    name: "get_public_project",
    arguments: { project_id: "demo-game" },
  };
  assert.deepEqual(
    await rpc("tools/call", call, 200, { "mcp-name": encoded(call.name) }),
    await lookup("demo-game"),
  );
  for (const value of [encoded("other"), "=?base64?%%%?="]) {
    assert.equal(
      (await rpc("tools/call", call, 400, { "mcp-name": value })).code,
      -32020,
    );
  }
  assert.equal(
    (
      await rpc("tools/call", { name: "get_public_project" }, 400, {
        "mcp-name": "edit",
      })
    ).code,
    -32020,
  );
  const unsupported = await rpc(
    "tools/list",
    {
      _meta: {
        ...minimalMeta,
        "io.modelcontextprotocol/protocolVersion": "old",
      },
    },
    400,
    { "mcp-protocol-version": "old" },
  );
  assert.equal(unsupported.code, -32022);
  assert.deepEqual(unsupported.data, {
    supported: [version],
    requested: "old",
  });
  await rpc("tools/call", { name: "edit" }, 400);
  await rpc(
    "tools/call",
    { name: "get_public_project", arguments: { project_id: "' OR 1" } },
    400,
  );
  assert.equal((await lookup("missing")).isError, true);
  const legacy = JSON.parse((await lookup("demo-game")).content[0].text);
  assert.equal(legacy.name, "Langit Nusantara");
  assert.deepEqual(
    Object.keys(legacy).sort(),
    "built category challenge codex id name tools url".split(" "),
  );
  assert.deepEqual(
    (await rpc("server/discover", {}, 200, member)).capabilities,
    { tools: {} },
  );
  assert.deepEqual((await rpc("events/list", {}, 200, member)).events, []);
  assert.deepEqual(
    (await rpc("events/list")).events.map((e) => e.name),
    [sub.name],
  );
  await subscribe(sub, 403, member);
  await subscribe({ ...sub, arguments: { category: "apps" } }, 400);
  for (const bad of [
    "whsec_x",
    "whsec_" + btoa("short"),
    "whsec_" + key() + " ",
    "bad",
  ])
    await subscribe(
      { ...sub, delivery: { ...sub.delivery, secret: bad } },
      400,
    );
  for (const bad of [
    url + "?a",
    url + "#a",
    url + "/x",
    url + "%20",
    url + " ",
    url.replace("https", "http"),
    url.replace(".com/", ".com:443/"),
    url.replace("connectors", "a@connectors"),
    url.replace(".com/", ".com.evil/"),
    url.replace("connectors", "evil.connectors"),
    ...["127.0.0.1", "10.0.0.1", "169.254.169.254", "[::1]", "2130706433"].map(
      (host) => url.replace("connectors.api.openai.com", host),
    ),
  ])
    await subscribe({ ...sub, delivery: { ...sub.delivery, url: bad } }, 400);
  assert.equal(calls.length, 0);
  console.log(
    "AC1, AC3, AC6: v13 upgrade, six entries + gallery order, authenticated schemas, public lookup and pre-fetch rejection OK",
  );
  for (receive of [
    () => Response.redirect(prefix + "b".repeat(32)),
    () => new Response(null, { status: 530 }),
    () => Response.json({ challenge: "wrong" }),
    () => Response.json({ challenge: calls.at(-2).body.challenge }),
    ({ challenge }) => Response.json({ challenge, pad: "x".repeat(4096) }),
    async (b) => {
      await sleep(3250);
      return echo(b);
    },
  ]) {
    const n = calls.length;
    const error = await subscribe(sub, 400);
    assert.equal(error.code, -32015);
    assert.equal(calls.length, n + 1);
    assert.equal(await active(), null);
  }
  const second = prefix + "b".repeat(32);
  const hold = Promise.withResolvers();
  receive = async (b) => {
    await hold.promise;
    return echo(b);
  };
  const n = calls.length;
  const race = subscribe(
    { ...sub, delivery: { ...sub.delivery, url: second } },
    400,
  );
  await wait(() => calls.length > n);
  await remove(second);
  hold.resolve();
  await race;
  assert.equal(await active(), null);
  receive = echo;
  const grant = await subscribe({ ...sub, ttlMs: 60000 });
  assert.ok(Date.parse(grant.refreshBefore) <= Date.now() + 60000);
  const initial = await active();
  assert.equal(grant.id, initial.id);
  assert.ok(
    initial.sealed &&
      !JSON.stringify(initial).includes(secret) &&
      !JSON.stringify(initial).includes(url),
  );
  checkSignature(calls.at(-1), grant.id, secret);
  const verified = calls.length;
  const refreshed = await Promise.all([subscribe(), subscribe()]);
  assert.ok(refreshed.every((x) => x.id === grant.id));
  assert.equal(calls.length, verified);
  assert.equal((await active()).generation, initial.generation);
  assert.ok((await active()).expires > initial.expires);
  await remove(url, member, 403);
  await remove(url, { [uid]: "other-id" });
  assert.equal(await count("mcp_grants"), 1);
  await restart();
  assert.equal((await subscribe()).id, grant.id);
  assert.equal(calls.length, verified);
  receive = () => Response.json({ challenge: "reused" });
  await subscribe(
    { ...sub, delivery: { ...sub.delivery, secret: "whsec_" + key() } },
    400,
  );
  assert.equal((await active()).id, grant.id);
  receive = echo;
  const rotated = {
    ...sub,
    delivery: { ...sub.delivery, secret: "whsec_" + key() },
  };
  assert.equal((await subscribe(rotated)).id, grant.id);
  assert.equal(calls.length, verified + 2);
  checkSignature(calls.at(-1), grant.id, rotated.delivery.secret);
  assert.equal(await pending(), 0);
  console.log(
    "AC2, AC3: signed challenges, redirect, simulated 530, timeout, oversize, stale echo, concurrent refresh, rotation, revoke race, restart OK",
  );
  const { cover } = await api("covers", await readFile("local/art/bakmi.webp"));
  assert.ok(cover);
  const data = {
    own: true,
    cover,
    name: "Karya 🎨",
    built: "A".repeat(2999),
    codex: "Peran Codex",
    category: "apps",
    url: "https://example.invalid",
    requestKey: crypto.randomUUID(),
  };
  const publish = (status = 200) =>
    api(
      "projects",
      { ...data, requestKey: crypto.randomUUID() },
      "POST",
      status,
    );
  await api("projects", data, "POST", 401, null);
  await api(
    "projects",
    { ...data, cover: "/api/covers/" + "a".repeat(36) },
    "POST",
    403,
  );
  await db.exec(
    "CREATE TRIGGER rollback_test BEFORE INSERT ON mcp_outbox BEGIN SELECT RAISE(ABORT, 'forced'); END;",
  );
  await publish(500);
  await db.exec("DROP TRIGGER rollback_test");
  assert.equal(await count("projects"), 6);
  assert.equal(await pending(), 0);
  const stalled = Promise.withResolvers();
  receive = async () => {
    await stalled.promise;
    return new Response(null, { status: events().length === 1 ? 503 : 204 });
  };
  const pair = Promise.all([api("projects", data), api("projects", data)]);
  await wait(() => events().length === 1);
  const [created, duplicate] = await Promise.race([
    pair,
    sleep(1500).then(() => [null]),
  ]);
  assert.ok(created?.id);
  assert.deepEqual(created, duplicate);
  assert.equal(await pending(), 1);
  assert.equal(await count("projects"), 7);
  await Promise.all([rpc("events/list"), rpc("events/list")]);
  assert.equal(events().length, 1);
  stalled.resolve();
  await wait(async () => (await pending()) === 0);
  assert.equal(events().length, 2);
  const [a, b] = events();
  assert.equal(a.raw, b.raw);
  assert.equal(a.body.eventId, a.h.get("webhook-id"));
  assert.deepEqual(a.body, {
    eventId: a.body.eventId,
    name: sub.name,
    timestamp: new Date(a.body.timestamp).toISOString(),
    data: { project_id: created.id },
    cursor: null,
  });
  assert.ok(+b.h.get("webhook-timestamp") > +a.h.get("webhook-timestamp"));
  for (const call of [a, b]) {
    checkSignature(call, grant.id, secret);
    checkSignature(call, grant.id, rotated.delivery.secret);
  }
  const item = JSON.parse((await lookup(created.id)).content[0].text);
  assert.equal(item.codex, data.codex);
  assert.equal(item.url, site + "/projects/" + created.id);
  assert.equal(item.name, data.name);
  assert.deepEqual(await api("projects", data), created);
  await api("projects", { ...data, name: "other" }, "POST", 409);
  const path = "projects/" + created.id;
  await api(
    path,
    { ...data, revision: 0, photos: [cover], requestKey: crypto.randomUUID() },
    "PUT",
  );
  await api(path + "/vote", {}, "PUT");
  await api(path + "/feature", {}, "PUT", 403);
  await api(path + "/feature", {}, "PUT", 200, "user_curator");
  assert.equal(await pending(), 0);
  assert.equal(events().length, 2);
  console.log(
    "AC4, AC5, AC6: forced rollback (expected Worker error), two simultaneous POSTs, one event, 503 → 204, dual signatures, replay, edit, vote, curator OK",
  );
  const idle = () => wait(async () => (await pending()) === 0);
  const statusResponse = (status) => new Response(null, { status });
  for (const [status, attempts] of [
    [413, 1],
    [302, 1],
    [429, 3],
    ["timeout", 2],
    [410, 1],
    [401, 1],
    [403, 1],
  ]) {
    const start = events().length;
    receive = async (body) => {
      if (body.challenge) return echo(body);
      if (status === "timeout") {
        if (events().length === start + 1) await sleep(3250);
        return statusResponse(204);
      }
      return status === 302
        ? Response.redirect(second)
        : statusResponse(status);
    };
    await publish();
    await idle();
    assert.equal(events().length - start, attempts, String(status));
    assert.equal(
      new Set(
        events()
          .slice(start)
          .map((c) => c.body.eventId),
      ).size,
      1,
    );
    if ([410, 401, 403].includes(status)) {
      assert.equal(await active(), null);
      await subscribe();
    } else assert.ok(await active());
  }
  // Defer on Retry-After, then move the due date in isolated storage instead of sleeping a minute.
  const defer = async () => {
    const start = events().length;
    receive = () =>
      new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    await publish();
    await wait(
      async () =>
        events().length > start &&
        (await first("SELECT due FROM mcp_outbox"))?.due > Date.now() + 50000,
    );
    return events().length;
  };
  const wake = async () => {
    await db.exec("UPDATE mcp_outbox SET due=0");
    await Promise.all([rpc("events/list"), rpc("events/list")]);
    await idle();
  };
  let sent = await defer();
  await restart();
  receive = () => statusResponse(204);
  await wake();
  assert.equal(events().length, sent + 1);
  assert.equal(events().at(-1).raw, events().at(-2).raw);
  sent = await defer();
  await remove();
  await remove();
  assert.equal(await pending(), 0);
  receive = echo;
  await subscribe();
  await wake();
  assert.equal(events().length, sent);
  sent = await defer();
  await db.exec("UPDATE mcp_grants SET expires=1");
  await wake();
  assert.equal(events().length, sent);
  receive = echo;
  await subscribe();
  sent = await defer();
  await db.exec("UPDATE mcp_grants SET sealed='bad'");
  await wake();
  assert.equal(events().length, sent);
  await remove();
  receive = echo;
  await subscribe();
  sent = await defer();
  await restart({ MCP_EVENTS_KEY: key() });
  await wake();
  await publish();
  assert.equal(await pending(), 0);
  assert.equal(events().length, sent);
  await restart({ MCP_OWNER_EMAIL: "changed@example.invalid" });
  await publish();
  assert.equal(await pending(), 0);
  await restart({ MCP_OWNER_EMAIL: "" });
  await subscribe(sub, 403);
  await publish();
  assert.equal(await pending(), 0);
  await restart({ MCP_EVENTS_KEY: "" });
  await subscribe(sub, 403);
  await remove();
  assert.equal(await active(), null);
  assert.equal(events().length, sent);
  assert.deepEqual(unexpected, []);
  console.log(
    "AC2, AC5: bounded 429, timeout, 413, redirect, 410/401/403, leased recovery, expiry, cancellation and disabled binding OK",
  );
  for (const [query, index] of [
    [
      "SELECT id FROM projects WHERE id='demo-game'",
      "sqlite_autoindex_projects",
    ],
    ["SELECT id FROM mcp_outbox WHERE due<=1 ORDER BY due LIMIT 4", "mcp_due"],
    [
      "SELECT id FROM mcp_grants WHERE binding='fixture' AND expires>0 AND EXISTS(SELECT 1 FROM projects WHERE id='demo-game') LIMIT 4",
      "mcp_active",
    ],
  ]) {
    const plan = (await db.prepare("EXPLAIN QUERY PLAN " + query).all()).results
      .map((x) => x.detail)
      .join(", ");
    assert.match(plan, new RegExp(index));
    assert.doesNotMatch(plan, /SCAN projects/);
    console.log(plan);
  }
} finally {
  await mf?.dispose();
  await rm(storage, { recursive: true, force: true });
}
