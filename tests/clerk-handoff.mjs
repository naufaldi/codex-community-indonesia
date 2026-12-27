import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { start } from "../local/runtime.mjs";

// Real Sites Worker in Miniflare. Clerk's Frontend API is a local stub that
// enforces the same rule as production: a callback must carry the __client
// cookie of the browser that started sign-in.
const before = process.argv.includes("--before"),
  phase = before ? "before" : "after",
  shots = process.env.GALLERY_SCREENSHOTS;
const site = "https://codex-idn.faldi-id.chatgpt.site",
  proxyUrl = site + "/__clerk",
  callback = proxyUrl + "/v1/oauth_callback?state=fixture&code=fixture";
const pk = "pk_live_" + btoa("clerk.codex-idn.faldi-id.chatgpt.site$");
const ua = {
  xAndroid:
    "Mozilla/5.0 (Linux; Android 16; Pixel 8 Pro Build/BP2A.250605.031; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 TwitterAndroid/12.54.3",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
  facebookIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0]",
  safariIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  desktop:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
};
const clerkJs = `window.Clerk={
 load:async o=>{window.config=o},addListener(){},openSignIn(){window.opened=true},
 session:null,
 async mountSignIn(el,o){window.mount=o;el.innerHTML='<div data-testid="provider" style="text-align:center;padding:24px;border:1px solid #ddd;border-radius:12px"><h1 style="font-size:28px">Masuk ke galeri</h1><p>Masuk untuk mengirim karya dan memberi dukungan.</p><button style="min-height:52px;width:100%;background:white;border:1px solid #cdcdcd;border-radius:8px">Masuk dengan Google</button></div>'}};`;
const upstream = [];
const outboundService = async (request) => {
  const url = new URL(request.url);
  upstream.push({
    path: url.pathname + url.search,
    cookie: request.headers.get("cookie"),
  });
  if (url.hostname !== "frontend-api.clerk.dev")
    return new Response(null, { status: 500 });
  if (url.pathname.startsWith("/npm/@clerk/"))
    return new Response(
      url.pathname.includes("/ui@")
        ? "window.__internal_ClerkUICtor=class {}"
        : clerkJs,
      { headers: { "content-type": "text/javascript" } },
    );
  if (url.pathname === "/v1/oauth_callback") {
    if (url.searchParams.has("err_code"))
      return Response.json(
        {
          errors: [
            {
              message: "Unauthorized request",
              long_message: "You are not authorized to perform this request",
              code: "authorization_invalid",
            },
          ],
          clerk_trace_id: "fixture",
        },
        { status: 403 },
      );
    const same = /(?:^|; )__client=started(?:;|$)/.test(
      request.headers.get("cookie") ?? "",
    );
    return new Response(null, {
      status: same ? 302 : 301,
      headers: {
        location: same
          ? site + "/sign-in#/sso-callback"
          : proxyUrl + "/v1/oauth_callback?err_code=authorization_invalid",
      },
    });
  }
  return new Response(null, { status: 404 });
};
const server = await start({
  local: false,
  sites: true,
  outboundService,
  bindings: {
    APP_ORIGIN: site,
    CLERK_PUBLISHABLE_KEY: pk,
    CLERK_SECRET_KEY: "sk_live_fixture",
    CLERK_PROXY_URL: proxyUrl,
  },
});
// Serve the Worker over loopback TLS so redirects and cookies behave like a
// real browser. Chromium cannot resolve any other host.
const certs = mkdtempSync(tmpdir() + "/handoff-");
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=fixture",
    "-keyout",
    certs + "/key.pem",
    "-out",
    certs + "/cert.pem",
  ],
  { stdio: "ignore" },
);
const tls = createServer(
  {
    key: readFileSync(certs + "/key.pem"),
    cert: readFileSync(certs + "/cert.pem"),
  },
  async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers))
      if (!k.startsWith(":"))
        headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    headers.set("cf-connecting-ip", "192.0.2.10");
    const response = await server.mf.dispatchFetch(site + req.url, {
      method: req.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: "manual",
    });
    const out = {};
    response.headers.forEach((v, k) => {
      if (
        k !== "set-cookie" &&
        k !== "content-encoding" &&
        k !== "content-length"
      )
        out[k] = v;
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    res.end(Buffer.from(await response.arrayBuffer()));
  },
);
await new Promise((resolve) => tls.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({
  args: [
    "--host-resolver-rules=MAP codex-idn.faldi-id.chatgpt.site 127.0.0.1:" +
      tls.address().port +
      ", MAP * ~NOTFOUND",
  ],
});
try {
  const open = async (agent, width, cookie) => {
    const mobile = width <= 390;
    const context = await browser.newContext({
      userAgent: agent,
      viewport: { width, height: mobile ? 844 : 800 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: "block",
      ignoreHTTPSErrors: true,
    });
    if (cookie)
      await context.addCookies([
        {
          name: "__client",
          value: "started",
          url: site,
          httpOnly: true,
          secure: true,
        },
      ]);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("https://cdn.jsdelivr.net/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    return { context, page, errors, test: (id) => page.getByTestId(id) };
  };
  const capture = async (page, name, width) => {
    if (shots)
      await page.screenshot({
        path: shots + "/" + name + "__" + width + "__" + phase + ".png",
        animations: "disabled",
        fullPage: true,
      });
  };
  const settled = (page) => page.locator('main[aria-busy="false"]').waitFor();

  for (const width of [390, 1280]) {
    // X Android in-app WebView: the system-browser handoff replaces Clerk.
    {
      const { context, page, errors, test } = await open(ua.xAndroid, width);
      await page.goto(site + "/submit");
      await settled(page);
      await test("login").click();
      await page.waitForURL(site + "/sign-in");
      await settled(page);
      await capture(page, "x-android-sign-in", width);
      if (!before) {
        await context.grantPermissions(["clipboard-read", "clipboard-write"], {
          origin: site,
        });
        await test("browser-handoff").waitFor();
        assert.equal(await page.evaluate(() => window.mount), undefined);
        assert.equal(await test("provider").count(), 0);
        assert.equal(
          await test("open-browser").getAttribute("href"),
          "intent://codex-idn.faldi-id.chatgpt.site/sign-in#Intent;scheme=https;end",
        );
        assert.equal(
          await test("sign-in-link").inputValue(),
          site + "/sign-in",
        );
        assert.match(
          await page.locator("h1").innerText(),
          /Buka di browser untuk masuk/,
        );
        assert.match(
          await page.locator(".handoff-tip").innerText(),
          /Buka di browser/,
        );
        for (const id of ["open-browser", "copy-link", "sign-in-link"])
          assert((await test(id).boundingBox()).height >= 44, id);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await test("copy-link").click();
        await page.getByText("Tautan disalin. Tempel di browser.").waitFor();
        assert.equal(
          await page.evaluate(() => navigator.clipboard.readText()),
          site + "/sign-in",
        );
        // A blocked clipboard leaves the clean URL selected for manual copy.
        await page.evaluate(() => {
          navigator.clipboard.writeText = () =>
            Promise.reject(new Error("blocked"));
        });
        await test("copy-link").click();
        await page
          .getByText("Salin tautan yang dipilih di atas secara manual.")
          .waitFor();
        assert.deepEqual(
          await page.evaluate(() => {
            const el = document.activeElement;
            return [
              el.dataset.testid,
              el.selectionStart,
              el.selectionEnd,
              el.value.length,
            ];
          }),
          [
            "sign-in-link",
            0,
            (site + "/sign-in").length,
            (site + "/sign-in").length,
          ],
        );
        await capture(page, "x-android-copy-fallback", width);
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    // iOS in-app browser: copy-link guidance for Safari, no Android intent.
    if (!before) {
      const { context, page, errors, test } = await open(ua.facebookIos, width);
      await page.goto(site + "/sign-in");
      await settled(page);
      await test("browser-handoff").waitFor();
      assert.equal(await test("open-browser").count(), 0);
      assert.match(await test("copy-link").getAttribute("class"), /primary/);
      assert.match(await page.locator(".handoff-tip").innerText(), /Safari/);
      assert.equal(await page.evaluate(() => window.mount), undefined);
      await capture(page, "ios-in-app-sign-in", width);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Ordinary browsers still mount Clerk sign-in directly with the same options.
    for (const agent of width <= 390
      ? [ua.chromeAndroid, ua.safariIos]
      : [ua.desktop]) {
      const { context, page, errors, test } = await open(agent, width);
      await page.goto(site + "/submit?from=gallery");
      await settled(page);
      await test("login").click();
      await page.waitForURL(site + "/sign-in");
      await page.waitForFunction(() => window.mount);
      const mount = await page.evaluate(() => window.mount);
      assert.deepEqual(mount, {
        routing: "hash",
        withSignUp: true,
        forceRedirectUrl: site + "/submit?from=gallery",
        signUpForceRedirectUrl: site + "/submit?from=gallery",
      });
      assert.equal(await test("browser-handoff").count(), 0);
      assert.equal(await test("browser-switch").count(), 0);
      await test("provider").waitFor();
      if (agent !== ua.safariIos) await capture(page, "normal-sign-in", width);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Callback lands in a different browser without the __client cookie.
    {
      const { context, page, errors, test } = await open(
        ua.chromeAndroid,
        width,
      );
      upstream.length = 0;
      await page.goto(callback);
      if (before) {
        await page.getByText("authorization_invalid").waitFor();
      } else {
        await settled(page);
        await test("browser-switch").waitFor();
        assert.match(
          await test("browser-switch").innerText(),
          /berpindah browser/,
        );
        await page.waitForFunction(() => window.mount);
        await test("provider").waitFor();
        assert.equal(page.url(), site + "/sign-in");
        assert.deepEqual(
          upstream.filter((c) => c.path.startsWith("/v1/")).map((c) => c.path),
          ["/v1/oauth_callback?state=fixture&code=fixture"],
        );
        assert.equal(await page.evaluate(() => location.search), "");
      }
      await capture(page, "callback-other-browser", width);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // A valid callback in the starting browser still reaches Clerk unchanged.
    if (!before) {
      const { context, page, errors } = await open(
        ua.chromeAndroid,
        width,
        true,
      );
      upstream.length = 0;
      await page.goto(callback);
      await page.waitForURL(site + "/sign-in#/sso-callback");
      const [call] = upstream.filter((c) => c.path.startsWith("/v1/"));
      assert.equal(call.path, "/v1/oauth_callback?state=fixture&code=fixture");
      assert.equal(call.cookie, "__client=started");
      assert.equal(upstream.filter((c) => c.path.startsWith("/v1/")).length, 1);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log(
      phase,
      width,
      "in-app handoff, copy fallback, normal sign-in, callback recovery and valid callback OK",
    );
  }
} finally {
  await browser.close();
  tls.close();
  await server.mf.dispose();
}
