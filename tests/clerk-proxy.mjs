import { renderTemplates } from "../scripts/build.mjs";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { getCookieSuffix } from "@clerk/shared/keys";

const site = "https://codex-idn.faldi-id.chatgpt.site",
  proxy = site + "/__clerk",
  upstream = "https://frontend-api.clerk.dev";
const pk = "pk_live_" + btoa("clerk.codex-idn.faldi-id.chatgpt.site$");
const stage = {
  APP_ORIGIN: site,
  CLERK_PUBLISHABLE_KEY: "pk_test_" + btoa("stub.invalid$"),
  CLERK_SECRET_KEY: "sk_test_fixture",
  CLERK_PROXY_PUBLISHABLE_KEY: pk,
  CLERK_PROXY_SECRET_KEY: "sk_live_fixture",
};
const active = {
  APP_ORIGIN: site,
  CLERK_PUBLISHABLE_KEY: pk,
  CLERK_SECRET_KEY: "sk_live_fixture",
  CLERK_PROXY_URL: proxy,
};
const ip = { "cf-connecting-ip": "192.0.2.10" };
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwtKey = publicKey.export({ type: "spki", format: "pem" });
// Create the inbound Request inside workerd so a missing edge IP stays missing.
// Inspect response cookies before crossing the runtime's HTTP boundary.
const { outputFiles } = await build({
  stdin: {
    contents: `
import sites from "./src/worker/sites";
export default {async fetch(input){
 const {url,options,env,location,fail}=await input.json();
 const calls=[];
 if(env.CLERK_JWT_KEY){
   env.DB={prepare(sql){
     if(!sql.startsWith("SELECT creatorId,(SELECT slug FROM creator_slugs"))throw Error("unexpected query");
     return {bind(owner){
       if(owner!=="user_fixture")throw Error("unexpected owner");
       return {first:async()=>null};
     }};
   }};
 }
 globalThis.fetch=async(url,init)=>{
 if(env.CLERK_JWT_KEY){
   calls.push("lookup");
   if(String(url)!=="https://api.clerk.com/v1/users/user_fixture" || init?.method!=="GET")
     throw Error("unexpected outbound request");
   return Response.json({object:"user",id:"user_fixture",first_name:"Fixture",last_name:"Maker"});
 }
 const headers=new Headers(init.headers);
 calls.push({url,redirect:init.redirect,method:init.method,headers:Object.fromEntries(headers),body:await new Response(init.body).text()});
 if(fail)throw Error("sensitive");
 if(url.endsWith("/challenge"))return new Response("verification_required",{status:403});
 return new Response(null,{status:302,headers:[["location",location],["set-cookie","__client=a; Secure; HttpOnly"],["set-cookie","__session=b; Expires=Wed, 21 Oct 2037 07:28:00 GMT"]]});
 };
 const res=await sites.fetch(new Request(url,options),env);
 return Response.json({status:res.status,cache:res.headers.get("cache-control"),location:res.headers.get("location"),cookies:res.headers.getAll("set-cookie"),body:await res.text(),calls});
}};`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "esm",
  conditions: ["worker", "workerd"],
  external: ["node:*"],
  define: {
    __ASSETS__: "{}",
    __TEMPLATES__: JSON.stringify(await renderTemplates()),
    "process.env.NODE_ENV": '"test"',
  },
});
const mf = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: "2026-07-01",
  compatibilityFlags: ["nodejs_compat"],
  outboundService: () => new Response(null, { status: 500 }),
});
try {
  const send = async (
    url = proxy,
    options = { headers: ip },
    env = stage,
    location = upstream + "/v1/ok?x=1#h",
    fail = false,
  ) =>
    (
      await mf.dispatchFetch("http://localhost/", {
        method: "POST",
        body: JSON.stringify({ url, options, env, location, fail }),
      })
    ).json();
  const suffix = await getCookieSuffix(pk);
  const r = await send(proxy + "/v1/client?x=%2F&x=2", {
    method: "POST",
    headers: {
      ...ip,
      origin: site,
      "x-forwarded-for": "evil",
      "x-forwarded-host": "evil.invalid",
      "x-forwarded-proto": "http",
      "x-real-ip": "evil",
      "clerk-secret-key": "evil",
      "x-platform": "private",
      cookie:
        "other=x; __client=y; __session_" +
        suffix +
        "=z; __client_fake=w; __client_12345678=bad",
    },
    body: "payload",
  });
  assert.equal(r.status, 302);
  assert.equal(r.calls.length, 1);
  const [call] = r.calls;
  assert.equal(call.url, upstream + "/v1/client?x=%2F&x=2");
  assert.equal(call.redirect, "manual");
  assert.equal(call.method, "POST");
  assert.equal(call.body, "payload");
  assert.equal(call.headers["clerk-secret-key"], stage.CLERK_PROXY_SECRET_KEY);
  assert.equal(call.headers["clerk-proxy-url"], proxy);
  assert.equal(call.headers["x-forwarded-for"], ip["cf-connecting-ip"]);
  assert.equal(call.headers.cookie, "__client=y; __session_" + suffix + "=z");
  assert.doesNotMatch(JSON.stringify(call.headers), /evil|private/);
  assert.equal(r.location, proxy + "/v1/ok?x=1#h");
  assert.equal(r.cache, "no-store");
  assert.equal(r.cookies.length, 2);
  assert.match(r.cookies[1], /Expires=Wed,/);
  const challenge = await send(
    proxy + "/challenge",
    { headers: { "cf-connecting-ip": "2001:db8::1" } },
    active,
  );
  assert.equal(challenge.status, 403);
  assert.equal(challenge.body, "verification_required");
  assert.equal(challenge.calls.length, 1);
  assert.equal(
    (
      await send(site + "/api/session", undefined, {
        ...active,
        CLERK_SECRET_KEY: "",
      })
    ).status,
    503,
  );
  const google = "https://accounts.google.com/o/oauth2/auth";
  const redirect = await send(
    proxy,
    { method: "HEAD", headers: ip },
    active,
    google,
  );
  assert.equal(redirect.location, google);
  assert.equal(redirect.calls.length, 1);
  assert.equal((await send()).calls[0].url, upstream + "/");
  for (const [url, options, env] of [
    [proxy.replace("https:", "http:")],
    ["https://evil.invalid/__clerk"],
    [proxy + "ish"],
    [proxy, { headers: { ...ip, origin: "https://evil.invalid" } }],
    [proxy, { method: "POST", headers: ip }],
    [proxy, { method: "OPTIONS", headers: { ...ip, origin: site } }],
    [proxy, { headers: { "x-forwarded-for": "192.0.2.10" } }],
    [proxy, { headers: { "cf-connecting-ip": "1,2" } }],
    [proxy, undefined, {}],
    [proxy, undefined, { ...stage, CLERK_PROXY_SECRET_KEY: "" }],
    [proxy, undefined, { ...active, CLERK_PROXY_URL: "https://evil.invalid" }],
    [proxy, undefined, { ...active, CLERK_SECRET_KEY: "" }],
    [proxy, undefined, { ...active, CLERK_PROXY_PUBLISHABLE_KEY: pk }],
  ]) {
    const denied = await send(url, options, env);
    assert(denied.status >= 400);
    assert.equal(denied.calls.length, 0);
  }
  // A rejected OAuth callback (another browser, no __client cookie) offers a
  // fresh sign-in. Valid callbacks and every other request still reach Clerk.
  const callback = proxy + "/v1/oauth_callback";
  const navigate = {
    ...ip,
    "sec-fetch-mode": "navigate",
    cookie: "__client=y",
  };
  for (const env of [stage, active])
    for (const headers of [navigate, ip]) {
      const rejected = await send(
        callback + "?err_code=authorization_invalid",
        { headers },
        env,
      );
      assert.equal(rejected.status, 302);
      assert.equal(rejected.location, site + "/sign-in?error=browser_switch");
      assert.equal(rejected.cache, "no-store");
      assert.equal(rejected.calls.length, 0);
    }
  const sso = site + "/sign-in#/sso-callback";
  for (const [query, headers] of [
    ["?state=s1&code=c1", navigate],
    ["?state=s1&code=c1&err_code=authorization_invalid", navigate],

    ["?err_code=other", navigate],
  ]) {
    const passed = await send(callback + query, { headers }, active, sso);
    assert.equal(passed.calls.length, 1);
    assert.equal(passed.calls[0].url, upstream + "/v1/oauth_callback" + query);
    if (headers.cookie)
      assert.equal(passed.calls[0].headers.cookie, "__client=y");
    assert.equal(passed.location, sso);
  }
  for (const [options, env] of [
    [{ method: "HEAD", headers: navigate }, active],
    [{ method: "POST", headers: { ...navigate, origin: site } }, active],
    [{ headers: navigate }, {}],
    [{ headers: { "sec-fetch-mode": "navigate" } }, active],
    [{ headers: { "cf-connecting-ip": "1,2" } }, active],
  ]) {
    const other = await send(
      callback + "?err_code=authorization_invalid",
      options,
      env,
    );
    assert.notEqual(other.location, site + "/sign-in?error=browser_switch");
    if (!options.headers["cf-connecting-ip"]?.includes(".")) {
      assert.equal(other.status, 503);
      assert.equal(other.calls.length, 0);
    }
  }
  const failure = await send(proxy, undefined, active, undefined, true);
  assert.equal(failure.status, 502);
  assert.doesNotMatch(failure.body, /sensitive|sk_live/);
  for (const env of [stage, active]) {
    const session = await send(site + "/api/session", undefined, env);
    assert.deepEqual(JSON.parse(session.body), {
      publishableKey: env.CLERK_PUBLISHABLE_KEY,
      ...(env === active ? { proxyUrl: proxy } : {}),
    });
    assert.equal(
      (
        await send(
          site + "/api/projects",
          { method: "POST", headers: { origin: site } },
          env,
        )
      ).status,
      401,
    );
  }
  const jwt = (changes = {}, cat = "cl_B7d4PD111AAA") => {
    const now = Math.floor(Date.now() / 1000);
    const part = (obj) =>
      Buffer.from(JSON.stringify(obj)).toString("base64url");
    const raw =
      part({
        alg: "RS256",
        typ: "JWT",
        kid: "fixture",
        cat,
      }) +
      "." +
      part({
        azp: site,
        sid: "sess_example",
        sub: "user_fixture",
        iat: now - 10,
        exp: now + 100,
        nbf: now - 10,
        iss: proxy,
        ...changes,
      });
    return (
      raw +
      "." +
      sign("RSA-SHA256", Buffer.from(raw), privateKey).toString("base64url")
    );
  };
  const signed = {
    ...active,
    CLERK_JWT_KEY: jwtKey,
    ORGANIZER_IDS: "user_fixture",
  };
  const bearer = (token) => ({ authorization: "Bearer " + token });
  const sessionUrl = site + "/api/session";
  async function checkSession(env, token, organizer, headers = {}) {
    const result = await send(
      sessionUrl,
      { headers: { ...bearer(token), ...headers } },
      env,
    );
    assert.equal(result.status, 200);
    const session = JSON.parse(result.body);
    const authenticated = organizer !== undefined;
    assert.equal(session.maker, authenticated ? "Fixture Maker" : undefined);
    assert.equal(session.organizer, organizer);
    assert.deepEqual(result.calls, authenticated ? ["lookup"] : []);
  }
  const valid = jwt();
  await checkSession(signed, valid, true);
  const other = "https://evil.invalid";
  const signature = valid.lastIndexOf(".") + 1;
  const invalid =
    valid.slice(0, signature) +
    (valid[signature] === "A" ? "B" : "A") +
    valid.slice(signature + 1);
  for (const token of [
    jwt({ iss: "https://clerk.codex-idn.faldi-id.chatgpt.site" }),
    jwt({ iss: other }),
    jwt({ iss: undefined }),
    jwt({ iss: proxy + "/" }),
    jwt({ iss: site + "/wrong" }),
    jwt({ azp: other }),
    jwt({ azp: undefined }),
    jwt({ sts: "pending" }),
    jwt({ exp: Math.floor(Date.now() / 1000) - 60 }),
    jwt({}, "cl_B7d4PD222AAA"),
    jwt({ sub: undefined }),
    jwt({ sid: undefined }),
    invalid,
  ]) {
    await checkSession(signed, token, undefined);
    const denied = await send(
      site + "/api/projects",
      { method: "POST", headers: { origin: site, ...bearer(token) } },
      signed,
    );
    assert.equal(denied.status, 401);
    assert.deepEqual(denied.calls, []);
  }
  await checkSession(signed, jwt({ iss: other }), undefined, {
    "clerk-proxy-url": other,
    "x-forwarded-host": "evil.invalid",
    "x-forwarded-proto": "https",
  });
  for (const [url, env] of [
    [other + "/api/session", signed],
    [sessionUrl, { ...signed, CLERK_PROXY_URL: proxy + "/" }],
    [
      sessionUrl,
      { ...signed, CLERK_PROXY_SECRET_KEY: stage.CLERK_PROXY_SECRET_KEY },
    ],
  ]) {
    const denied = await send(url, { headers: bearer(valid) }, env);
    assert.equal(denied.status, 503);
    assert.deepEqual(denied.calls, []);
  }
  const crossOrigin = await send(
    site + "/api/projects",
    { method: "POST", headers: { origin: other, ...bearer(valid) } },
    signed,
  );
  assert.equal(crossOrigin.status, 403);
  assert.deepEqual(crossOrigin.calls, []);
  const development = {
    APP_ORIGIN: site,
    CLERK_PUBLISHABLE_KEY: stage.CLERK_PUBLISHABLE_KEY,
    CLERK_SECRET_KEY: stage.CLERK_SECRET_KEY,
  };
  for (const config of [development, stage]) {
    const env = { ...config, CLERK_JWT_KEY: jwtKey };
    await checkSession(env, jwt({ iss: "https://stub.invalid" }), false);
    await checkSession(env, valid, undefined);
  }
  console.log(
    "rejected OAuth callback recovery and valid callback pass-through OK",
  );
  console.log(
    "signed proxy session, issuer isolation, claim checks and protected writes OK",
  );
  console.log(
    "workerd proxy, cookies, redirects, isolation, rejection, staged/active session and anonymous writes OK",
  );
} finally {
  await mf.dispose();
}
