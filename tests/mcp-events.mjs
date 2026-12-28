import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import {
  generateKeyPairSync,
  sign,
  randomBytes,
  createHmac,
  createHash,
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
let onUpload;
async function outboundService(r) {
  if (r.url === "https://fixture.invalid/put" && onUpload) return onUpload();
  if (new URL(r.url).origin === "https://publish.x.com")
    return Response.json({
      type: "rich",
      provider_name: "X",
      url: "https://x.com/user/status/123",
      html: "<b>post</b>",
    });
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
// Wrap only the isolated Sites bundle. Failures and barriers never ship.
async function withFaults() {
  const script = await readFile("dist/server/index.js", "utf8");
  await mf.setOptions({
    modules: [
      {
        type: "ESModule",
        path: "fixture.mjs",
        contents: `
        import worker from "./sites.mjs";
        export default {fetch(request,env,ctx) {
          const fault=request.headers.get("test-fault");
          if(!fault) return worker.fetch(request,env,ctx);
          const bucket=env.COVERS;
          const covers={
            head:key=>bucket.head(key),
            async put(...args) {
              if(fault==="put") throw Error("fixture R2 unavailable");
              const result=await bucket.put(...args);
              if(fault==="pause") await fetch("https://fixture.invalid/put");
              return result;
            }
          };
          return worker.fetch(request,{...env,COVERS:covers},ctx);
        }};
      `,
      },
      {
        type: "ESModule",
        path: "sites.mjs",
        contents:
          `
        let failEncoding=true;
        function CompressionStream(...args) {
          if(failEncoding) { failEncoding=false; throw Error("fixture encoding failure"); }
          return new globalThis.CompressionStream(...args);
        }
      ` + script,
      },
    ],
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["COVERS"],
    d1Persist: storage + "/db",
    r2Persist: storage + "/covers",
    bindings,
    outboundService,
  });
  db = await mf.getD1Database("DB");
}
function decodePng(png) {
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.deepEqual([...png.subarray(24, 29)], [8, 2, 0, 0, 0]);
  const parts = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString("ascii", offset + 4, offset + 8) === "IDAT")
      parts.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const pixels = inflateSync(Buffer.concat(parts));
  assert.equal(pixels.length, 630 * 3601);
  for (let y = 0; y < 630; y++) {
    const row = y * 3601;
    assert.equal(pixels[row], 1);
    for (let x = 4; x <= 3600; x++) pixels[row + x] += pixels[row + x - 3];
  }
  return pixels;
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
  // Sites discovers the catalog before the owner sets up any subscription.
  const ownerCatalog = (await rpc("tools/list")).tools;
  assert.deepEqual(
    ownerCatalog.map((t) => t.name),
    ["get_public_project", "generate_project_cover", "send_private_cover_test"],
  );
  const sendTest = {
    name: "send_private_cover_test",
    arguments: { confirm: "send_once" },
  };
  await rpc("tools/call", sendTest, 403);
  for (const args of [{}, { confirm: true }, { confirm: "send_once", url }])
    await rpc("tools/call", { ...sendTest, arguments: args }, 400);
  await rpc(
    "tools/call",
    {
      name: "generate_project_cover",
      arguments: {
        project_id: "demo-game",
        request_id: "a".repeat(32),
        direction: {
          motif: "studio",
          layout: "center",
          seed: 1,
          palette: ["#ffffff", "#152035", "#3355aa", "#ee8811", "#ffee77"],
        },
      },
    },
    403,
  );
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
    "built category challenge codex id name source_url tools tweet url youtube".split(
      " ",
    ),
  );
  assert.deepEqual(
    (await rpc("server/discover", {}, 200, member)).capabilities,
    { tools: {} },
  );
  assert.deepEqual((await rpc("events/list", {}, 200, member)).events, []);
  assert.deepEqual(
    (await rpc("events/list")).events.map((e) => e.name),
    [sub.name, "project.cover_requested"],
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
  const coverSub = { ...sub, name: "project.cover_requested" };
  await subscribe(coverSub, 403, member);
  const coverGrant = await subscribe(coverSub);
  assert.notEqual(coverGrant.id, grant.id);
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
  assert.equal(item.url, site + "/projects/" + created.slug);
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
  receive = () => new Response(null, { status: 204 });
  const link = {
    ...data,
    requestKey: crypto.randomUUID(),
    cover: undefined,
    photos: [],
  };
  const [linkProject, replay] = await Promise.all([
    api("projects", link),
    api("projects", link),
  ]);
  assert.deepEqual(linkProject, replay);
  await idle();
  const delivered = events().slice(2);
  assert.deepEqual(delivered.map((x) => x.body.name).sort(), [
    coverSub.name,
    sub.name,
  ]);
  const request = delivered.find((x) => x.body.name === coverSub.name);
  checkSignature(request, coverGrant.id, secret);
  assert.deepEqual(request.body.data, {
    project_id: linkProject.id,
    request_id: request.body.eventId,
  });
  assert.equal(
    JSON.parse((await lookup(linkProject.id)).content[0].text).source_url,
    data.url,
  );
  await api(
    "projects/" + linkProject.id,
    {
      ...link,
      revision: 0,
      requestKey: crypto.randomUUID(),
      cover,
      photos: [cover],
    },
    "PUT",
  );
  assert.equal(await pending(), 0);
  assert.equal(events().length, 4);
  const title = Buffer.from(
    await crypto.subtle.digest("SHA-256", Buffer.from(data.name)),
  ).toString("hex");
  const auto = await api(
    "covers?source=tweet:123&title=" + title,
    await readFile("local/art/gema.webp"),
  );
  const automatic = await api("projects", {
    ...data,
    ...auto,
    photos: [auto.cover],
    tweet: "https://x.com/user/status/123",
    requestKey: crypto.randomUUID(),
  });
  await idle();
  const coverRequest = events()
    .slice(4)
    .filter((x) => x.body.name === coverSub.name);
  assert.equal(coverRequest.length, 1);
  assert.deepEqual(coverRequest[0].body.data, {
    project_id: automatic.id,
    request_id: coverRequest[0].body.eventId,
  });
  checkSignature(coverRequest[0], coverGrant.id, secret);
  assert.equal(
    JSON.parse((await lookup(automatic.id)).content[0].text).tweet,
    "123",
  );
  const direction = {
    motif: "orbit",
    layout: "left",
    palette: ["#082040", "#ffffff", "#3366dd", "#ee8833", "#ffdd33"],
    seed: 42,
  };
  const toolCall = (event, art = direction) => ({
    name: "generate_project_cover",
    arguments: { ...event.body.data, direction: art },
  });
  const generate = (event, art) => rpc("tools/call", toolCall(event, art));
  const ledger = (event) =>
    db
      .prepare("SELECT * FROM mcp_cover_requests WHERE id=?")
      .bind(event.body.eventId)
      .first();
  const detail = (id) => api("projects/" + id, undefined, "GET");
  assert.equal(await count("mcp_cover_requests"), 2);
  assert.equal((await generate(request)).structuredContent.status, "stale");
  const invocation = toolCall(coverRequest[0]);
  const ownerTools = (await rpc("tools/list")).tools;
  assert.deepEqual(ownerTools, ownerCatalog);
  assert.equal(ownerTools[1].name, invocation.name);
  assert.equal(ownerTools[1].annotations.readOnlyHint, false);
  for (const headers of [member, { [uid]: "different" }]) {
    assert.deepEqual(
      (await rpc("tools/list", {}, 200, headers)).tools,
      headers === member ? tools.tools : ownerCatalog,
    );
    await rpc("tools/call", invocation, 403, headers);
  }
  for (const headers of [
    { "mcp-method": "events/list" },
    { "mcp-name": "get_public_project" },
  ])
    await rpc("tools/call", invocation, 400, headers);
  for (const patch of [
    { project_id: "demo-game" },
    { request_id: "0".repeat(32) },
  ])
    await rpc(
      "tools/call",
      { ...invocation, arguments: { ...invocation.arguments, ...patch } },
      403,
    );
  for (const patch of [
    { request_id: undefined },
    { url: "https://evil.invalid" },
    { project_id: "bad!" },
  ])
    await rpc(
      "tools/call",
      { ...invocation, arguments: { ...invocation.arguments, ...patch } },
      400,
    );
  for (const patch of [
    { seed: -1 },
    { seed: 65536 },
    { palette: ["#fff"] },
    { motif: "<svg>" },
    { url: "https://evil.invalid" },
    { shapes: Array(33).fill({}) },
  ])
    await rpc(
      "tools/call",
      toolCall(coverRequest[0], { ...direction, ...patch }),
      400,
    );
  assert.equal((await ledger(coverRequest[0])).attempts, 0);
  assert.equal((await ledger(coverRequest[0])).objectKey, null);
  const beforeApply = await detail(automatic.id);
  assert.equal(beforeApply.cover, auto.cover);
  const attemptsPair = await Promise.all([
    generate(coverRequest[0]),
    generate(coverRequest[0]),
  ]);
  assert.ok(
    attemptsPair.every((x) =>
      ["busy", "applied"].includes(x.structuredContent.status),
    ),
  );
  const result = attemptsPair.find((x) => !x.isError);
  assert.ok(result);
  assert.equal(
    result.structuredContent.project_url,
    site + "/projects/" + automatic.slug,
  );
  assert.deepEqual(await generate(coverRequest[0]), result);
  assert.equal(
    (await generate(coverRequest[0], { ...direction, seed: 99 }))
      .structuredContent.status,
    "conflict",
  );
  const generated = new URL(result.structuredContent.cover_url).pathname;
  const changed = await detail(automatic.id);
  assert.equal(changed.revision, 1);
  assert.deepEqual(changed.photos, [generated]);
  assert.equal(changed.cover, generated);
  assert.equal((await ledger(coverRequest[0])).attempts, 1);
  for (const path of [
    "projects?view=latest",
    "creators/" + changed.creatorId,
  ]) {
    const items = (await api(path, undefined, "GET", 200, null)).items;
    assert.equal(items.find((x) => x.id === automatic.id).cover, generated);
  }
  const image = await mf.dispatchFetch(site + generated);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("x-content-type-options"), "nosniff");
  assert.match(
    image.headers.get("content-security-policy"),
    /default-src 'none'; sandbox/,
  );
  const png = Buffer.from(await image.arrayBuffer());
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const orbitPixels = decodePng(png);
  const receipt = () => first("SELECT * FROM mcp_cover_test");
  const dispatch = () => rpc("tools/call", sendTest);
  const untouched = async () =>
    Promise.all(
      [
        "projects",
        "photos",
        "project_edits",
        "mcp_outbox",
        "mcp_cover_requests",
        "mcp_grants",
        "mcp_cover_grants",
      ].map(
        async (table) =>
          (await db.prepare("SELECT * FROM " + table + " ORDER BY 1").all())
            .results,
      ),
    );
  const baseline = await untouched();
  const sampleBucket = await mf.getR2Bucket("COVERS");
  const storedBefore = (await sampleBucket.list()).objects.map((o) => o.key);
  const priorCalls = calls.length;
  for (const headers of [member, { [uid]: "different" }])
    await rpc("tools/call", sendTest, 403, headers);
  assert.equal(await receipt(), null);
  const sentTests = await Promise.all([dispatch(), dispatch()]);
  assert.deepEqual(sentTests.map((r) => r.structuredContent.status).sort(), [
    "already_claimed",
    "webhook_accepted",
  ]);
  assert.equal((await dispatch()).structuredContent.status, "already_claimed");
  assert.equal(calls.length, priorCalls + 1);
  const sample = calls.at(-1);
  checkSignature(sample, coverGrant.id, secret);
  const { project_id, request_id } = sample.body.data;
  assert.match(project_id, /^private-test-[a-f0-9]{32}$/);
  assert.match(request_id, /^[a-f0-9]{32}$/);
  const claimed = await receipt();
  assert.deepEqual(sample.body, {
    eventId: request_id,
    name: coverSub.name,
    timestamp: new Date(claimed.dispatched).toISOString(),
    data: { project_id, request_id },
    cursor: null,
  });
  assert.equal(claimed.httpStatus, 204);
  assert.equal(claimed.readAt, null);
  assert.equal(claimed.rendered, null);
  const privateRead = { name: "get_public_project", arguments: { project_id } };
  const denied = async (headers = {}) => {
    for (const call of [sendTest, privateRead, toolCall(sample)])
      await rpc("tools/call", call, 403, headers);
  };
  await denied(member);
  await denied({ [uid]: "different" });
  await db.exec("UPDATE mcp_cover_test SET expires=1");
  await denied();
  await db
    .prepare("UPDATE mcp_cover_test SET expires=?")
    .bind(claimed.expires)
    .run();
  for (const patch of [
    { request_id: coverRequest[0].body.eventId },
    { project_id: automatic.id },
  ])
    await rpc(
      "tools/call",
      {
        ...toolCall(sample),
        arguments: { ...toolCall(sample).arguments, ...patch },
      },
      403,
    );
  await rpc("tools/call", toolCall(sample, { ...direction, seed: -1 }), 400);
  assert.deepEqual(await receipt(), claimed);
  const story = JSON.parse((await lookup(project_id)).content[0].text);
  assert.match(story.name, /Uji pribadi/);
  assert.doesNotMatch(JSON.stringify(story), /url|https?:/i);
  assert.ok((await receipt()).readAt >= claimed.dispatched);
  assert.equal((await receipt()).rendered, null);
  const renders = await Promise.all([generate(sample), generate(sample)]);
  assert.ok(
    renders.some((r) => r.structuredContent.status === "private_rendered"),
  );
  const rendered = await receipt();
  assert.ok(rendered.rendered >= rendered.readAt);
  assert.equal(
    rendered.pngSha256,
    createHash("sha256").update(png).digest("hex"),
  );
  assert.equal(rendered.pngBytes, png.length);
  assert.deepEqual(JSON.parse(rendered.direction), {
    ...direction,
    palette: direction.palette.map((c) => c.toUpperCase()),
  });
  assert.deepEqual((await generate(sample)).structuredContent, {
    status: "private_rendered",
  });
  assert.equal(
    (await generate(sample, { ...direction, seed: 9 })).structuredContent
      .status,
    "conflict",
  );
  assert.deepEqual(await receipt(), rendered);
  assert.deepEqual(await untouched(), baseline);
  assert.deepEqual(
    (await sampleBucket.list()).objects.map((o) => o.key),
    storedBefore,
  );
  assert.equal(calls.length, priorCalls + 1);
  console.log(
    "Private sample: one signed dispatch, isolated read, PNG digest and size, replay, conflicts and unchanged public data OK",
  );
  const html = await (
    await mf.dispatchFetch(site + "/projects/" + automatic.slug)
  ).text();
  for (const tag of ["og:image", "twitter:image"])
    assert.ok(html.includes(tag + '" content="' + site + generated + '"'));
  const retained = {
    ...link,
    cover: generated,
    photos: [generated],
    requestKey: crypto.randomUUID(),
  };
  await api("projects", retained, "POST", 403);
  const edit = (id, revision, body, status = 200) =>
    api(
      "projects/" + id,
      { ...body, revision, requestKey: crypto.randomUUID() },
      "PUT",
      status,
    );
  await edit(automatic.id, 0, link, 409);
  await edit(automatic.id, 1, retained);
  assert.deepEqual((await detail(automatic.id)).photos, [generated]);
  await edit(automatic.id, 2, link);
  assert.deepEqual((await detail(automatic.id)).photos, []);
  assert.equal((await mf.dispatchFetch(site + generated)).status, 404);
  assert.deepEqual(await generate(coverRequest[0]), result);
  assert.equal((await detail(automatic.id)).revision, 3);
  console.log(
    "AC7–11: owner/principal, closed input, signed request, duplicate claim, replay, gallery/detail/portfolio/SEO, PNG bytes",
    png.length,
    "retention and removal OK",
  );
  const fresh = async (patch = {}) => {
    const body = { ...link, requestKey: crypto.randomUUID(), ...patch };
    const { id, slug } = await api("projects", body);
    await idle();
    const requests = events().filter(
      (e) => e.body.name === coverSub.name && e.body.data.project_id === id,
    );
    return { body, id, slug, requests, event: requests[0] };
  };
  const youtube = await fresh({ url: "https://youtu.be/abcde123456" });
  assert.equal(youtube.requests.length, 1);
  assert.equal(
    JSON.parse((await lookup(youtube.id)).content[0].text).youtube,
    "abcde123456",
  );
  const city = await generate(youtube.event, {
    ...direction,
    motif: "city",
    layout: "right",
  });
  const cityKey = new URL(city.structuredContent.cover_url).pathname;
  const cityPixels = decodePng(
    Buffer.from(await (await mf.dispatchFetch(site + cityKey)).arrayBuffer()),
  );
  let difference = 0;
  for (let i = 1; i < cityPixels.length; i += 97)
    if (cityPixels[i] !== orbitPixels[i]) difference++;
  assert.ok(difference > 1000);
  await edit(youtube.id, 1, { ...link, photos: [cover], cover });
  assert.deepEqual((await detail(youtube.id)).photos, [cover]);
  assert.deepEqual(await api("projects", youtube.body), { id: youtube.id, slug: youtube.slug });
  const mixed = await fresh({
    cover,
    photos: [
      cover,
      (await api("covers", await readFile("local/art/ruang.webp"))).cover,
    ],
  });
  assert.equal(mixed.requests.length, 0);
  receive = echo;
  const siblingSub = {
    ...coverSub,
    delivery: { ...sub.delivery, url: second },
  };
  await subscribe(siblingSub);
  await denied();
  receive = () => new Response(null, { status: 204 });
  const siblings = await fresh();
  assert.equal(siblings.requests.length, 2);
  const competing = await Promise.all(
    siblings.requests.map((e) => generate(e)),
  );
  assert.deepEqual(competing.map((r) => r.structuredContent.status).sort(), [
    "applied",
    "stale",
  ]);
  assert.equal((await detail(siblings.id)).revision, 1);
  const winning = (await detail(siblings.id)).cover;
  assert.deepEqual(
    Buffer.from(await (await mf.dispatchFetch(site + winning)).arrayBuffer()),
    png,
  );
  await rpc("events/unsubscribe", siblingSub);
  // Isolate a lost-response scenario in this disposable fixture.
  await db.exec("DELETE FROM mcp_cover_test");
  receive = async () => {
    await sleep(3250);
    return new Response(null, { status: 204 });
  };
  const beforeTimeout = calls.length;
  assert.equal((await dispatch()).structuredContent.status, "delivery_unknown");
  assert.equal((await dispatch()).structuredContent.status, "already_claimed");
  assert.equal(calls.length, beforeTimeout + 1);
  assert.equal((await receipt()).httpStatus, null);
  assert.ok((await receipt()).finished);
  const timedOut = calls.at(-1);
  const denyTimedOut = async () => {
    await rpc("tools/call", sendTest, 403);
    await rpc("tools/call", toolCall(timedOut), 403);
    await rpc(
      "tools/call",
      {
        ...privateRead,
        arguments: { project_id: timedOut.body.data.project_id },
      },
      403,
    );
  };
  receive = () => new Response(null, { status: 204 });
  console.log(
    "AC8–11: YouTube, replacement, mixed exclusion, two grants, deterministic 1200x630 RGB PNG, differing sampled channels",
    difference,
  );
  await withFaults();
  const fault = (event, name) =>
    rpc("tools/call", toolCall(event), 200, { "test-fault": name });
  const encoding = await fresh();
  const recovery = await fresh();
  const expireLease = (event) =>
    db
      .prepare("UPDATE mcp_cover_requests SET lease=0 WHERE id=?")
      .bind(event.body.eventId)
      .run();
  const bucket = await mf.getR2Bucket("COVERS");
  const original = await detail(recovery.id);
  assert.equal(
    (await generate(encoding.event)).structuredContent.status,
    "busy",
  );
  const interrupted = await ledger(encoding.event);
  assert.equal(await bucket.head(interrupted.objectKey), null);
  assert.equal((await detail(encoding.id)).revision, 0);
  await expireLease(encoding.event);
  assert.equal(
    (await generate(encoding.event)).structuredContent.status,
    "applied",
  );
  assert.equal(
    (await fault(recovery.event, "put")).structuredContent.status,
    "busy",
  );
  const failed = await ledger(recovery.event);
  assert.equal(await bucket.head(failed.objectKey), null);
  assert.equal(
    (await generate(recovery.event)).structuredContent.status,
    "busy",
  );
  await expireLease(recovery.event);
  await db.exec(
    "CREATE TRIGGER fail_cover BEFORE INSERT ON photos BEGIN SELECT RAISE(ABORT,'injected'); END;",
  );
  assert.equal(
    (await generate(recovery.event)).structuredContent.status,
    "busy",
  );
  await db.exec("DROP TRIGGER fail_cover");
  const staged = await bucket.head(failed.objectKey);
  assert.equal(
    staged.customMetadata.generatedRequest,
    recovery.event.body.eventId,
  );
  assert.equal(staged.customMetadata.owner, undefined);
  assert.equal(staged.customMetadata.source, undefined);
  assert.equal((await mf.dispatchFetch(site + failed.objectKey)).status, 404);
  assert.deepEqual(await detail(recovery.id), original);
  await expireLease(recovery.event);
  assert.equal(
    (await fault(recovery.event, "put")).structuredContent.status,
    "applied",
  );
  assert.equal((await detail(recovery.id)).cover, failed.objectKey);
  assert.equal((await ledger(recovery.event)).attempts, 3);
  assert.equal((await bucket.head(failed.objectKey)).version, staged.version);
  const duringUpload = async (item, action, status = 200) => {
    const ready = Promise.withResolvers(),
      release = Promise.withResolvers();
    onUpload = async () => {
      ready.resolve();
      await release.promise;
      return new Response(null, { status: 204 });
    };
    const inFlight = rpc("tools/call", toolCall(item.event), status, {
      "test-fault": "pause",
    });
    try {
      await Promise.race([
        ready.promise,
        inFlight.then(() => assert.fail("did not pause")),
      ]);
      await action();
    } finally {
      release.resolve();
      onUpload = undefined;
    }
    return inFlight;
  };
  const raceItem = await fresh();
  const raced = await duringUpload(raceItem, async () => {
    assert.equal((await detail(raceItem.id)).revision, 0);
    await edit(raceItem.id, 0, raceItem.body);
  });
  assert.equal(raced.structuredContent.status, "stale");
  const orphan = (await ledger(raceItem.event)).objectKey;
  assert.equal((await mf.dispatchFetch(site + orphan)).status, 404);
  assert.deepEqual((await detail(raceItem.id)).photos, []);
  await db
    .prepare("UPDATE mcp_cover_requests SET expires=1 WHERE project=?")
    .bind(raceItem.id)
    .run();
  const revokeItem = await fresh();
  await wait(async () => !(await bucket.head(orphan)));
  await duringUpload(
    revokeItem,
    () => rpc("events/unsubscribe", coverSub),
    403,
  );
  assert.equal((await detail(revokeItem.id)).revision, 0);
  await rpc("tools/call", toolCall(revokeItem.event), 403);
  await denyTimedOut();
  receive = echo;
  await subscribe(coverSub);
  await denyTimedOut();
  await rpc("tools/call", toolCall(revokeItem.event), 403);
  await restart({ MCP_DISABLE_COVERS: "1" });
  await denyTimedOut();
  assert.deepEqual(await rpc("tools/list"), tools);
  await rpc("tools/call", invocation, 403);
  receive = () => new Response(null, { status: 204 });
  assert.equal((await fresh()).requests.length, 0);
  assert.equal((await mf.dispatchFetch(site + winning)).status, 200);
  await restart();
  console.log(
    "AC11–12: injected encoding and R2 failures and transaction rollback, lease recovery, creator save and revoke during upload, orphan cleanup and disable OK",
  );
  await rpc("events/unsubscribe", {
    name: coverSub.name,
    delivery: { mode: "webhook", url },
  });
  assert.equal(await count("mcp_cover_grants"), 0);
  console.log(
    "Owner-only signed cover requests, automatic inclusion, manual exclusion, replay and public source OK",
  );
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
  await rpc("tools/call", invocation, 403);
  assert.deepEqual(await rpc("tools/list"), tools);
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
      "SELECT g.id FROM mcp_grants g JOIN projects p ON p.id='demo-game' LEFT JOIN mcp_cover_grants cg ON cg.subscription=g.id WHERE g.binding='fixture' AND g.expires>0 AND (cg.subscription IS NULL OR p.cover='/dots/community-dots.webp' OR p.cover GLOB '/api/covers/auto/*') LIMIT 4",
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
