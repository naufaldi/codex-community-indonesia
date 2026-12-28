import { renderTemplates } from "../scripts/build.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const before = process.argv.includes("--before"),
  logoutOnly = process.argv.includes("--logout"),
  phase = before ? "before" : "after";
const site = "https://codex-idn.faldi-id.chatgpt.site",
  proxyUrl = site + "/__clerk";
const templates = before ? null : await renderTemplates();
const assets = before
  ? process.env.GALLERY_BASELINE + "/dist/public"
  : "dist/public";
if (before)
  assert(
    process.env.GALLERY_BASELINE,
    "Set GALLERY_BASELINE to the saved baseline directory",
  );
const creator = { maker: "Ayu Wibowo", creatorId: "a".repeat(32) };
const project = {
  ...creator,
  id: "demo-game",
  category: "games",
  name: "Peta Cerita",
  votes: 3,
  url: "",
  tools: "",
  challenge: "",
  cover: "/fixture/saku.webp",
  photos: ["/fixture/saku.webp", "/fixture/ruang.webp"],
  built: "Permainan tentang cerita warga Indonesia.",
  codex: "Codex membantu menguji navigasi keyboard.",
  codexExcerpt: "Codex membantu menguji navigasi keyboard.",
  featured: 1,
  canEdit: false,
};

// A replacement root has its own width and no dependency on the app's mount ID.
function provider(el) {
  const card = document.createElement("div");
  card.dataset.testid = "provider";
  card.style.cssText =
    "font:14px/1.5 system-ui;text-align:center;padding:32px clamp(16px,5vw,38px);border:1px solid #ddd;border-radius:12px;box-shadow:0 8px 28px #0002;overflow-wrap:anywhere";
  el.replaceWith(card);
  window.showCard = (state) => {
    const error = state !== "normal";
    if (!error && window.config.appearance.elements.headerTitle) {
      const { title, subtitle } = window.config.localization.signIn.start;
      const styles = window.config.appearance.elements;
      card.style.cssText = "text-align:center;max-width:100%";
      Object.assign(card.style, styles.cardBox);
      card.innerHTML = "<h1></h1><p></p><button>Masuk dengan Google</button>";
      card.querySelector("h1").textContent = title;
      card.querySelector("p").textContent = subtitle;
      const button = card.querySelector("button");
      Object.assign(
        button.style,
        { width: "100%", background: "white" },
        styles.socialButtonsBlockButton,
        styles.socialButtonsBlockButtonText,
      );
      button.onclick = () => window.showCard("error");
      return;
    }
    card.style.width = error ? "min(400px,100%)" : "min(356px,100%)";
    card.style.minHeight =
      state === "tall" ? "125vh" : error ? "392px" : "260px";
    card.innerHTML =
      '<strong style="font-size:17px">' +
      (error ? "Verifikasi akun" : "Masuk ke komunitas") +
      "</strong>" +
      (error
        ? '<div role="alert" style="margin:32px 0;padding:16px;color:#a22;background:#fff8f8;border:1px solid #f99;border-radius:6px">Verifikasi belum selesai. Coba lagi.</div>'
        : "") +
      '<button style="margin-top:20px;min-height:44px;width:100%;border:0;background:#303038;color:white;border-radius:6px">' +
      (error ? "Mulai lagi" : "Masuk dengan Google") +
      "</button>" +
      (error
        ? '<div style="font-size:12px;margin-top:22px;color:#555">Kode referensi<br>fixture-' +
          "abc123".repeat(11) +
          "</div>"
        : "");
    card.querySelector("button").onclick = () =>
      window.showCard(error ? "normal" : "error");
  };
  window.showCard("normal");
}
const browser = await chromium.launch({
  ignoreDefaultArgs: [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
});
try {
  for (const [vp, width, height] of [
    ["desktop", 1370, 1091],
    ["submit-desktop", 1369, 1173],
    ["short", 1280, 720],
    ["narrow", 320, 700],
    ["mobile", 390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width <= 390,
      hasTouch: width <= 390,
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(6000);
    const errors = [],
      scripts = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    let empty = false,
      rejectMount = false,
      fail = false,
      active = true,
      signed = false;
    await page.route("**/*", async (r) => {
      const u = new URL(r.request().url());
      const js = (body) =>
        r.fulfill({
          contentType: "text/javascript",
          body,
          headers: { "access-control-allow-origin": "*" },
        });
      if (u.hostname === "cdn.jsdelivr.net") return js("");
      if (u.origin === site && u.pathname === "/api/session")
        return r.fulfill({
          json: {
            publishableKey: active
              ? "pk_live_" + btoa("clerk." + u.hostname + "$")
              : "pk_test_" + btoa("stub.invalid$"),
            ...(active ? { proxyUrl } : {}),
            ...(r.request().headers().authorization
              ? { maker: "Fixture" }
              : {}),
          },
        });
      if (u.pathname.includes("/npm/@clerk/")) {
        scripts.push(u.href);
        return js(
          u.pathname.includes("/ui@")
            ? "window.__internal_ClerkUICtor=class {}"
            : `window.Clerk={
 load:async o=>{window.config=o;if(${fail}) throw Error("fixture")},
 addListener(fn){this.notify=fn},openSignIn(){window.opened=true},
 async signOut(options){
   sessionStorage.setItem("fixture-redirect",options?.redirectUrl ?? "");
   if(window.failure==="unchanged") throw Error("fixture");
   this.session=null;
   this.notify();
   if(window.failure==="changed") throw Error("fixture");
   await new Promise(resolve=>setTimeout(resolve,150));
   if(options?.redirectUrl) location.assign(options.redirectUrl);
 },
 session:${signed ? "{id:'fixture',getToken:async()=> 'fixture'}" : "null"},
 async mountSignIn(el,o){await new Promise(r=>setTimeout(r,90));if(${rejectMount})throw Error("fixture");window.mount=o;(${provider})(el)}}`,
        );
      }
      if (u.origin !== site) {
        errors.push("unexpected external request");
        return r.abort();
      }
      if (u.pathname === "/api/viewer") {
        assert(signed && r.request().headers().authorization);
        return r.fulfill({
          json: [{ id: project.id, votes: 3, voted: 0, canEdit: 1 }],
        });
      }
      if (u.pathname === "/api/projects")
        return r.fulfill({
          json: {
            items: u.searchParams.get("category") || empty ? [] : [project],
          },
        });
      if (u.pathname === "/api/projects/demo-game")
        return r.fulfill({ json: { ...project, canEdit: signed } });
      if (u.pathname === "/api/creators/" + creator.creatorId)
        return r.fulfill({ json: { creator, items: [project] } });
      if (["/fixture/saku.webp", "/fixture/ruang.webp"].includes(u.pathname))
        return r.fulfill({ path: "local/art/" + u.pathname.split("/").pop() });
      if (templates && !u.pathname.includes("."))
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: u.pathname === "/privasi" ? templates.privasi : templates.index,
        });
      return r.fulfill({
        path:
          assets +
          (u.pathname === "/privasi"
            ? "/privasi.html"
            : u.pathname.includes(".")
              ? u.pathname
              : "/index.html"),
      });
    });
    const test = (id) => page.getByTestId(id);
    const capture = async (name) => {
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (!before) {
        const metrics = await page.evaluate(() => {
          const rect = (selector) =>
            document.querySelector(selector).getBoundingClientRect();
          const footer = rect("footer"),
            main = rect("main"),
            header = rect("header .wrap");
          return {
            bottom: Math.abs(
              footer.bottom + scrollY - document.documentElement.scrollHeight,
            ),
            gutters: Math.abs(header.x - footer.x),
            gap: footer.top - main.bottom,
            privacy: [
              ...document.querySelectorAll('a[href="/privasi"]'),
            ].filter((a) => a.offsetHeight).length,
          };
        });
        assert.equal(await page.locator("footer").count(), 1);
        assert(
          metrics.bottom <= 2 &&
            metrics.gutters <= 1 &&
            Math.abs(metrics.gap) <= 1,
          name + JSON.stringify(metrics),
        );
        assert.equal(metrics.privacy, 1);
      }
      if (process.env.GALLERY_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.GALLERY_SCREENSHOTS +
            "/" +
            name +
            "__" +
            vp +
            "__" +
            phase +
            ".png",
          animations: "disabled",
          fullPage: true,
        });
    };
    const go = async (path) => {
      await page.goto(site + path);
      await page.locator('main[aria-busy="false"], main.privacy').waitFor();
    };
    if (logoutOnly) {
      const detail = "/projects/demo-game";
      const navigations = [];
      page.on("request", (req) => {
        if (req.isNavigationRequest() && req.frame() === page.mainFrame())
          navigations.push(req.url());
      });
      if (!before) {
        // A verified owner can open the account dialog before the slower
        // per-project permissions arrive. Fail logout with the session intact.
        signed = true;
        const viewer = site + "/api/viewer?*";
        const held = Promise.withResolvers();
        const requests = [];
        const observe = (r) => {
          if (r.url().startsWith(site + "/api/")) requests.push(r);
        };
        page.on("request", observe);
        await page.route(
          viewer,
          async (route) => {
            await held.promise;
            await route.fallback();
          },
          { times: 1 },
        );
        const sent = page.waitForRequest(viewer);
        await go(detail);
        await sent;
        await page.evaluate(() => {
          window.Clerk.signOut = () =>
            new Promise((_, reject) => {
              window.rejectLogout = () => reject(Error("offline"));
            });
        });
        await test("account").click();
        await test("logout").click();
        await page.waitForFunction(() => !!window.rejectLogout);
        const response = page.waitForResponse(viewer);
        held.resolve();
        await (await response).finished();
        await page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            ),
        );
        assert(await test("vote").isDisabled());
        assert.equal(await test("edit-project").count(), 0);
        await page.evaluate(() => window.rejectLogout());
        await page.locator("dialog [role=alert]:not(:empty)").waitFor();
        await test("close").click();
        await test("edit-project").waitFor();
        assert(await test("vote").isEnabled());
        assert.equal(await test("edit-project").count(), 1);
        assert.deepEqual(navigations, [site + detail]);
        assert(requests.every((r) => r.method() === "GET"));
        assert.equal(
          requests.filter((r) => r.url().includes("/api/viewer?")).length,
          1,
        );
        page.off("request", observe);
        console.log(
          "Owner controls resumed after failed logout without replay OK",
        );
      }
      for (const failure of [null, "unchanged", "changed"]) {
        signed = true;
        await go(detail);
        await test("edit-project").waitFor();
        if (!before) {
          const config = await page.evaluate(() => ({
            title: window.config.localization.signIn.start.titleCombined,
            label: window.config.localization.socialButtonsBlockButton,
            height:
              window.config.appearance.elements.socialButtonsBlockButton
                .minHeight,
          }));
          assert.deepEqual(config, {
            title: "Masuk ke galeri",
            label: "Masuk dengan {{provider|titleize}}",
            height: "52px",
          });
        }
        await test("account").click();
        await page.evaluate((mode) => {
          window.failure = mode;
        }, failure);
        navigations.length = 0;
        signed = false;
        const loaded = page.waitForEvent("domcontentloaded");
        await test("logout").click();
        if (failure === "unchanged") {
          await page.locator("dialog [role=alert]:not(:empty)").waitFor();
          assert(await test("logout").isEnabled());
          assert.deepEqual(navigations, []);
          // An external change must still reload after a failed sign-out.
          await page.evaluate(() => {
            window.Clerk.session = null;
            window.Clerk.notify();
          });
        }
        await loaded;
        if (!before)
          assert.equal(
            await page.evaluate(() =>
              sessionStorage.getItem("fixture-redirect"),
            ),
            site + "/",
          );
        const reload = before || !!failure;
        assert.deepEqual(navigations, [site + (reload ? detail : "/")]);
        assert.equal(
          await page.evaluate(
            () => performance.getEntriesByType("navigation")[0].type,
          ),
          reload ? "reload" : "navigate",
        );
        await test(reload ? "project-detail" : "featured-grid").waitFor();
        assert.equal(await test("edit-project").count(), 0);
        await test("account").filter({ hasText: "Masuk" }).waitFor();
        console.log(
          phase,
          failure ?? "logout",
          reload ? "detail reload" : "home",
          "OK",
        );
        if (before) break;
      }
      assert.deepEqual(errors, []);
      await page.close();
      break;
    }
    const original = "/submit?from=gallery";
    await go(original);
    await test("login").focus();
    await capture("entry");
    await test("login").press("Enter");
    {
      await page.waitForURL(site + "/sign-in");
      await page.waitForFunction(() => window.mount);
      const { mount, signInUrl, attrs } = await page.evaluate(() => ({
        mount: window.mount,
        signInUrl: window.config.signInUrl,
        attrs: document.querySelector("script[data-clerk-publishable-key]")
          .dataset.clerkProxyUrl,
      }));
      assert.equal(attrs, proxyUrl);
      assert.equal(signInUrl, "/sign-in");
      assert.equal(mount.routing, "hash");
      assert.equal(mount.withSignUp, true);
      assert.equal(mount.forceRedirectUrl, site + original);
      assert.equal(mount.signUpForceRedirectUrl, site + original);
      assert.equal(scripts.length, 4);
      assert(scripts.every((u) => u.startsWith(proxyUrl + "/npm/@clerk/")));
    }
    const checkPanel = async (selector) => {
      if (before) return;
      assert.equal(await page.locator("header .actions").count(), 0);
      const [main, panel, target, privacy] = await Promise.all(
        ["main", ".account-panel", selector, ".privacy-link"].map((s) =>
          page.locator(s).boundingBox(),
        ),
      );
      for (const box of [panel, target, privacy]) {
        assert(Math.abs(box.x + box.width / 2 - main.x - main.width / 2) <= 2);
        assert(box.width <= Math.min(main.width, 440));
      }
      assert(
        privacy.y >= target.y + target.height - 1 &&
          privacy.y - target.y - target.height <= 16,
      );
      assert(
        Math.abs(panel.y + panel.height / 2 - main.y - main.height / 2) <= 2,
      );
      assert.equal(await page.locator("main button:visible").count(), 1);
      assert.equal(
        await page
          .locator("main button")
          .evaluate((el) => el.offsetHeight >= 44),
        true,
      );
    };
    if (!before)
      assert.equal(
        await page.evaluate(
          () => window.config.localization.signIn.protectCheck.restartButton,
        ),
        "Mulai lagi",
      );
    await checkPanel("[data-testid=provider]");
    if (!before) {
      assert.equal(
        await page.getByText("Masuk ke galeri", { exact: true }).count(),
        1,
      );
      assert.equal(
        await test("provider").locator("p").innerText(),
        "Masuk untuk mengirim karya dan memberi dukungan.",
      );
      assert.ok(
        (await test("provider").locator("button").boundingBox()).height >= 52,
      );
    }
    await capture("signin");
    await test("provider").locator("button").click();
    await checkPanel("[data-testid=provider]");
    assert.equal(await page.locator("[role=alert]").count(), 1);
    await capture("verification-error");
    await test("provider").locator("button").press("Enter");
    assert.equal(await page.locator("[role=alert]").count(), 0);
    await page.evaluate(() => window.showCard("tall"));
    await checkPanel("[data-testid=provider]");
    await page.locator(".privacy-link").scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => scrollY > 0));
    await capture("tall");
    fail = true;
    const retry = async (id) => {
      await Promise.all([
        page.waitForEvent("domcontentloaded"),
        test(id).press("Enter"),
      ]);
      await page.locator("main[aria-busy=false]").waitFor();
    };
    await go("/submit");
    await checkPanel("[data-testid=login]");
    await capture("recovery");
    if (!before) {
      assert.equal(await page.locator("[role=alert]").count(), 1);
      assert.equal(await test("login").innerText(), "Coba lagi");
      await retry("login");
      assert.equal(await page.locator("#account-error").count(), 1);
      await page.locator(".back").focus();
      await page.keyboard.press("Tab");
      assert(
        await test("login").evaluate((el) => el === document.activeElement),
      );
    }
    fail = false;
    await retry("login");
    await test("login").waitFor();
    assert.equal(await page.locator("#account-error").count(), 0);
    await checkPanel("[data-testid=login]");
    await capture("recovered");
    await go("/projects/demo-game/edit");
    await checkPanel("[data-testid=login]");
    await capture("edit");
    signed = true;
    await page.goto(site + "/sign-in");
    await page.waitForURL(site + original);
    await test("submit-project").waitFor();
    if (!before) {
      const clearance = await page.evaluate(
        () =>
          document.querySelector("footer").getBoundingClientRect().top -
          document.querySelector("form").getBoundingClientRect().bottom,
      );
      assert(clearance >= 31 && clearance <= 65);
    }
    await capture("form");
    await page
      .locator("[name=cover]")
      .setInputFiles(
        ["bakmi", "saku", "ruang", "gema", "langit", "pulang"].map(
          (name) => "local/art/" + name + ".webp",
        ),
      );
    await test("thumbnail").nth(5).waitFor();
    await page.locator("[type=submit]:enabled").waitFor();
    await capture("photos-full");
    await go("/projects/demo-game/edit");
    await test("submit-project").waitFor();
    assert(
      await page.locator("h1").evaluate((el) => el === document.activeElement),
    );
    await capture("editor");
    signed = false;
    rejectMount = true;
    await go("/sign-in");
    await page.locator("#account-error").waitFor();
    if (!before) await checkPanel("[data-testid=login]");
    await capture("mount-error");
    rejectMount = false;
    await retry(before ? "account" : "login");
    await page.waitForFunction(() => window.mount);
    await page.evaluate(() =>
      sessionStorage.setItem("clerk-return", "https://evil.invalid/submit"),
    );
    await go("/sign-in?redirect_url=https://evil.invalid");
    assert.equal(
      await page.evaluate(() => window.mount.forceRedirectUrl),
      site + "/",
    );
    fail = true;
    empty = true;
    await go("/");
    await test("empty-results").waitFor();
    await page.locator("#account-error").waitFor({ state: "attached" });
    assert.equal(await page.locator("#account-error").count(), 1);
    await capture("public-recovery");
    await test("popular").click();
    await page
      .locator("nav [data-testid=popular][aria-current=page]")
      .waitFor();
    await page.locator("#results[aria-busy=false]").waitFor();
    fail = false;
    await go("/");
    await test("empty-results").waitFor();
    await capture("empty");
    empty = false;
    await page.locator(".empty a[href='/?view=latest']").click();
    await test("latest-grid").waitFor();
    await go("/");
    await test("featured-grid").waitFor();
    if (!before) {
      assert.equal(await page.locator("header .brand img").count(), 1);
      assert.equal(await page.locator(".hero .friends img").count(), 1);
      assert.deepEqual(
        await page
          .locator("nav a")
          .evaluateAll((links) => links.map((a) => a.lastChild.textContent)),
        ["Pilihan", "Populer", "Terbaru"],
      );
    }
    await capture("gallery");
    await page.locator("#category").selectOption("apps");
    await test("empty-results").waitFor();
    await capture("category-empty");
    await page.locator(".empty a").click();
    await test("featured-grid").waitFor();
    await go("/featured");
    await test("featured-grid").waitFor();
    await capture("collection");
    await go("/projects/demo-game");
    await capture("detail");
    await test("next-photo").click();
    await page.locator('.art[src$="ruang.webp"]').waitFor();
    if (!before)
      assert.equal(
        await page.locator(".full-image").getAttribute("href"),
        site + "/fixture/ruang.webp",
      );
    await go("/creators/" + creator.creatorId);
    await capture("creator");
    await go("/privasi");
    await capture("privacy");
    if (!before && ["desktop", "mobile"].includes(vp)) {
      const hold = async (pattern) => {
        const gate = Promise.withResolvers();
        await page.route(
          pattern,
          async (route) => {
            await gate.promise;
            await route.fallback();
          },
          { times: 1 },
        );
        return gate.resolve;
      };
      const resolveGuest = await hold(site + "/api/session");
      await go("/");
      await test("popular").click();
      await test("popular-grid").waitFor();
      await page.locator("#category").selectOption("apps");
      await test("empty-results").waitFor();
      const target = page.url();
      assert(await test("account").isDisabled());
      resolveGuest();
      await test("account").click();
      await page.waitForFunction(() => window.mount);
      assert.equal(
        await page.evaluate(() => window.mount.forceRedirectUrl),
        target,
      );

      signed = true;
      const resolveViewer = await hold(site + "/api/viewer?*");
      await go("/projects/demo-game");
      await test("project-detail").waitFor();
      assert(await test("vote").isDisabled());
      assert.equal(await test("edit-project").count(), 0);
      await test("next-photo").click();
      await page.locator('.art[src$="ruang.webp"]').waitFor();
      await test("next-photo").focus();
      const scroll = await page.evaluate(() => scrollY);
      resolveViewer();
      await test("edit-project").waitFor();
      assert(
        await test("next-photo").evaluate(
          (el) => document.activeElement === el,
        ),
      );
      assert.equal(await page.evaluate(() => scrollY), scroll);
      assert.equal(
        await page.locator(".full-image").getAttribute("href"),
        site + "/fixture/ruang.webp",
      );
      signed = false;
      console.log(
        vp,
        "late guest return, owner verification, photo, focus and scroll OK",
      );
    }
    active = false;
    await go("/submit");
    await test("login").click();
    await page.waitForFunction(() => window.opened);
    assert.deepEqual(errors, []);
    console.log(
      phase,
      vp,
      "replacement card, error, recovery, redirects, form, gallery, detail, profile, dev modal",
      "OK",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
