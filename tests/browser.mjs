import { chromium } from "playwright";
import { checkPhotoFocus } from "./photo-focus.mjs";
import assert from "node:assert/strict";
import { start, backfill } from "../local/runtime.mjs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
const task = process.env.GALLERY_SCREENSHOTS || ".wrangler/gallery-browser";
await mkdir(task, { recursive: true });
const baseline = process.argv.includes("--before");
const loader = process.argv.includes("--loader");
const server = await start({ local: loader || !baseline });
const { origin, db, mf } = server;
let browser;
const errors = [];
const viewports = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
};
try {
  browser = await chromium.launch({
    ignoreDefaultArgs: [
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  const normal = baseline && !loader ? server : await start({ local: false });
  try {
    for (const [vp, { width, height, ...mobile }] of Object.entries(
      viewports,
    )) {
      const ctx = await browser.newContext({
        viewport: { width, height },
        ...mobile,
        reducedMotion: "reduce",
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      const throttle = (on) =>
        cdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: on ? 400 : 0,
          downloadThroughput: on ? 500000 / 8 : -1,
          uploadThroughput: on ? 500000 / 8 : -1,
          connectionType: on ? "cellular3g" : "wifi",
        });
      page.setDefaultTimeout(9000);
      page.on("console", (m) => {
        if (m.type() === "error") errors.push([vp, page.url(), m.text()]);
      });
      page.on("pageerror", (e) => errors.push([vp, page.url(), e.message]));
      page.on("requestfailed", (r) => {
        if (!r.failure().errorText.includes("ABORTED"))
          errors.push([vp, r.url(), r.failure().errorText]);
      });
      page.on("response", (r) => {
        if (r.status() >= 500) errors.push([vp, r.url(), r.status()]);
      });
      const test = (name) => page.getByTestId(name);
      const see = (name) => test(name).first().waitFor();
      const go = async (path) => {
        await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      };
      const click = async (name) => test(name).first().click();
      const capture = async (name, fullPage = false) => {
        await page
          .locator(".cover img[data-src]")
          .first()
          .waitFor({ state: "detached" });
        await page.evaluate(async () => {
          await Promise.all(Array.from(document.images).map((i) => i.decode()));
        });
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          name + " overflow",
        );
        await page.screenshot({
          path:
            task +
            "/" +
            name +
            "__" +
            vp +
            (baseline ? "__before.png" : "__after.png"),
          fullPage,
          animations: "disabled",
        });
        console.log(vp, name);
      };
      const account = async (name, control = "account") => {
        await click(control);
        await Promise.all([page.waitForEvent("domcontentloaded"), click(name)]);
      };
      if (loader) {
        const { checkLoader } = await import("./loader.mjs");
        await checkLoader({
          page,
          origin,
          normal: normal.origin,
          baseline,
          capture,
          go,
          see,
          click,
          throttle,
          vp,
        });
        await ctx.close();
        continue;
      }
      await page.goto(normal.origin);
      await see("empty-results");
      await capture("gallery-empty", true);
      if (baseline) {
        await ctx.close();
        continue;
      }
      assert.equal(
        await page.locator(".empty a.primary").getAttribute("href"),
        "/submit",
      );
      await click("account");
      await see("signin");
      await click("signin");
      await page
        .locator("dialog [role=alert]")
        .getByText(/belum tersedia/)
        .waitFor();
      if (vp === "mobile") {
        const gate = Promise.withResolvers();
        await page.route(
          "**/art/langit.webp",
          async (route) => {
            await gate.promise;
            await route.continue();
          },
          { times: 1 },
        );
        try {
          await go("/");
          await see("featured-grid");
          const second = page.locator(".cover img").nth(1);
          assert(await second.getAttribute("data-src"));
          await second.scrollIntoViewIfNeeded();
          await page.locator(".cover img[src$='pulang.webp']").waitFor();
          await second.evaluate((img) => img.decode());
        } finally {
          gate.resolve();
        }
        await page
          .locator(".cover img")
          .first()
          .evaluate((img) => img.decode());
        await page.evaluate(() => scrollTo(0, 0));
        console.log(
          "Mobile scroll released secondary covers while first was held",
        );
      } else {
        await go("/");
        await see("featured-grid");
      }
      assert.equal(await page.locator("article").count(), 6);
      await page.waitForFunction(
        () => !!customElements.get("ui-button"),
        null,
        { timeout: 18000 },
      );
      await capture("gallery");
      const creator = test("card-demo-game").locator("a.maker");
      const href = await creator.getAttribute("href");
      assert.equal(href, "/creators/dimas-arya");
      if (vp === "mobile") await creator.locator(".avatar").tap();
      else await creator.press("Enter");
      await see("portfolio-grid");
      assert.equal(page.url(), origin + href);
      assert.deepEqual(await page.locator("article h2").allTextContents(), [
        "Ruang Studio",
        "Langit Nusantara",
        "Gema",
      ]);
      await click("share-profile");
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        origin + href,
      );
      await click("vote");
      await see("sign-in-prompt");
      await page.keyboard.press("Escape");
      await page.goBack();
      await see("featured-grid");
      assert.ok(
        await page.evaluate(() => {
          const range = document.createRange();
          range.selectNodeContents(
            document.querySelector(".hero h1").firstChild,
          );
          const title = range.getBoundingClientRect();
          return [...document.querySelectorAll(".friends")].every((i) => {
            const r = i.getBoundingClientRect();
            return r.left >= title.right || r.top >= title.bottom;
          });
        }),
        "Dots clear the headline",
      );
      assert.deepEqual(
        await page.locator(".brand img").evaluateAll((images) =>
          images.map((i) => {
            const r = i.getBoundingClientRect();
            return (
              i.getAttribute("src") === "/dots/codex-id-dot.svg" &&
              i.alt === "" &&
              i.naturalWidth > 0 &&
              r.left >= 0 &&
              r.right <= innerWidth &&
              r.top > 0 &&
              r.bottom < innerHeight &&
              getComputedStyle(i).animationName === "none"
            );
          }),
        ),
        [true],
      );
      const category = page.getByRole("combobox", { name: "Kategori" });
      const cancelPicker = async (expected) => {
        assert.equal(await category.inputValue(), expected);
        const box = await category.boundingBox();
        assert.ok(box.height >= 44 && box.x + box.width <= width);
        if (vp === "mobile") await category.tap();
        else await category.click();
        await page.locator("select:open").waitFor();

        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Escape");
        await page.locator("select:open").waitFor({ state: "hidden" });
        assert.equal(await category.inputValue(), expected);
        assert.ok(
          await category.evaluate((el) => document.activeElement === el),
        );
      };
      const chooseSite = async () => {
        await category.press("Space");
        await page.locator("select:open").waitFor();
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        if (
          (await category
            .locator("option:enabled")
            .first()
            .getAttribute("value")) === ""
        )
          await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
      };
      const firstVote = await test("vote").first().boundingBox();
      assert.ok(
        firstVote.height >= 44 && firstVote.y + firstVote.height <= height,
      );

      const metrics = await page.evaluate(() => {
        const entries = performance.getEntriesByType("resource");
        return {
          requests: entries.length,
          api: entries.filter((e) => e.name.includes("/api/")).length,
          bytes: entries
            .filter((e) => /\/(art|dots)\//.test(e.name))
            .reduce((n, e) => n + e.transferSize, 0),
        };
      });
      console.log("first load", vp, metrics);
      assert.equal(metrics.api, 2);
      assert.ok(metrics.bytes > 0 && metrics.bytes <= 2097152);
      await page.keyboard.press("Tab");
      assert.ok(
        await page
          .locator(".brand")
          .evaluate((el) => el.matches(":focus-visible")),
      );
      let lists = 0,
        documents = 0;
      page.on("request", (r) => {
        if (r.url().includes("/api/projects?")) lists++;
        if (r.resourceType() === "document") documents++;
      });
      await page.evaluate(() => {
        window.proof = 1;
        window.bar = document.querySelector(".toolbar");
      });
      await test("popular").focus();
      await page.keyboard.press("Enter");
      await see("popular-grid");
      assert.equal(
        await page.evaluate(() => window.proof),
        1,
        "preserve gallery document",
      );
      assert.equal(
        await page.locator("article h2").first().textContent(),
        "Saku",
      );
      assert.ok(
        await test("popular").evaluate((el) => el === document.activeElement),
      );
      assert.equal(
        await page
          .locator(".grid")
          .evaluate((el) => getComputedStyle(el).animationName),
        "none",
      );
      let release;
      const held = new Promise((r) => (release = r));
      const delayed = page.waitForRequest(/api\/projects.*view=latest/);
      await page.route(
        "**/api/projects?view=latest*",
        async (route) => {
          await held;
          await route.fulfill({ status: 400, json: { error: "stale" } });
        },
        { times: 1 },
      );
      await click("latest");
      await delayed;
      if (vp === "desktop")
        await page.emulateMedia({ reducedMotion: "no-preference" });
      await click("popular");
      await page.waitForSelector("#results[aria-busy=false]");
      assert.equal(
        await page
          .locator(".grid")
          .evaluate((el) => getComputedStyle(el).animationName),
        vp === "desktop" ? "arrive" : "none",
      );
      const stale = page.waitForResponse((r) => r.status() === 400);
      release();
      await stale;
      await page.emulateMedia({ reducedMotion: "reduce" });
      await test("latest").focus();
      await page.keyboard.press("Tab");
      assert.ok(await category.evaluate((el) => el.matches(":focus-visible")));
      await cancelPicker("");
      await chooseSite();
      await page.waitForURL("**/?view=popular&category=sites");
      await see("card-demo-site");
      await page.waitForSelector("#results[aria-busy=false]");
      assert.equal(await page.evaluate(() => window.proof), 1);
      await page.goBack();
      await page.waitForSelector("#results[aria-busy=false]");
      assert.equal(await category.inputValue(), "");
      await page.goForward();
      await page.waitForSelector("#results[aria-busy=false]");
      assert.equal(await category.inputValue(), "sites");
      assert.equal(lists, 6);
      assert.equal(documents, 0);
      assert.ok(
        await page.evaluate(
          () => window.bar === document.querySelector(".toolbar"),
        ),
      );
      console.log(
        vp,
        "6 list requests, 0 document requests, same toolbar through history",
      );
      await page.reload();
      await see("card-demo-site");
      assert.equal(await page.locator("article").count(), 1);
      assert.equal(await category.inputValue(), "sites");
      await capture("popular-filter");
      await db.exec(
        "UPDATE projects SET category='other' WHERE id='demo-game'",
      );
      await click("latest");
      await see("latest-grid");
      await page.selectOption("select", "games");
      await see("empty-results");
      await capture("latest-empty");
      await page.locator(".empty a").click();
      await see("latest-grid");
      await db.exec(
        "UPDATE projects SET category='games' WHERE id='demo-game'",
      );
      await throttle(true);
      await page.route(
        "**/api/projects?*",
        async (route) => {
          await new Promise((r) => setTimeout(r, 500));
          await route.abort("failed");
        },
        { times: 1 },
      );
      await go("/");
      await see("load-error");
      await capture("gallery-retry");
      const length = await page.evaluate(() => history.length);
      await click("retry");
      await see("featured-grid");
      assert.equal(await page.evaluate(() => history.length), length);
      await throttle(false);
      for (const [path, id, name] of [
        ["/featured", "share-collection", "collection"],
        ["/projects/ruang-studio", "share-project", "detail"],
      ]) {
        if (name === "collection") {
          await page.getByRole("link", { name: "Lihat koleksi" }).click();
          await page.waitForURL(origin + path);
          await see("featured-grid");
          const picks = (
            await db
              .prepare(
                "SELECT id,substr(codex,1,180) excerpt FROM projects WHERE featured IS NOT NULL ORDER BY featured DESC,id",
              )
              .all()
          ).results;
          assert.deepEqual(
            await page.locator("article").evaluateAll((nodes) =>
              nodes.map((n) => ({
                id: n.dataset.testid.slice(5),
                excerpt: n.querySelector(".excerpt").textContent,
              })),
            ),
            picks,
          );
          assert.equal(await page.locator("article.lead").count(), 1);
          await page.getByRole("button", { name: "Bagikan koleksi" }).waitFor();
        } else await go(path);
        await see(id);
        const beforeShare = await test(id).boundingBox();
        if (name === "detail") {
          const vote = await test("vote").boundingBox();
          assert.equal(vote.y, beforeShare.y);
          assert.ok(vote.height >= 44);
          await test(id).press("Enter");
          assert.equal(await test(id).getAttribute("aria-expanded"), "true");
          assert.ok(
            await test("copy-project").evaluate(
              (el) => el === document.activeElement,
            ),
          );
          await page.keyboard.press("Escape");
          assert.ok(
            await test(id).evaluate((el) => el === document.activeElement),
          );
          await click(id);
          await page.locator("h1").click();
          assert.equal(await test(id).getAttribute("aria-expanded"), "false");
          assert.ok(beforeShare.height >= 44);
        }
        await click(id);
        if (name === "detail") await click("copy-project");
        await see("share-result");
        assert.deepEqual(await test(id).boundingBox(), beforeShare);
        const copied = await page.evaluate(() =>
          navigator.clipboard.readText(),
        );
        assert.equal(copied, origin + path);
        await capture(name, true);
        if (name === "collection") {
          await category.selectOption("sites");
          await page.waitForURL("**/featured?category=sites");
          await page.reload();
          await see("card-demo-site");
          assert.equal(await category.inputValue(), "sites");
          assert.equal(await page.locator("article").count(), 1);
          await click(id);
          await see("share-result");
          assert.equal(
            await page.evaluate(() => navigator.clipboard.readText()),
            origin + "/featured",
          );
          await category.selectOption("");
          await page.waitForURL(origin + "/featured");
          await page.waitForSelector("#results[aria-busy=false]");
          await see("featured-grid");
          assert.equal(await page.locator("article").count(), 6);
        }
        const guest = await browser.newPage();
        try {
          await guest.goto(copied, { waitUntil: "domcontentloaded" });
          await guest
            .getByTestId(name === "detail" ? "project-detail" : "featured-grid")
            .waitFor();
          assert.equal(await guest.getByTestId("account").innerText(), "Masuk");
        } finally {
          await guest.close();
        }
      }
      if (vp === "mobile") await checkSingleCover(page, origin);
      await checkMixedPhotos(page, origin, vp);
      await checkPhotoFocus(page, origin);
      await go("/projects/unknown");
      await see("not-found");

      await go("/projects/demo-site");
      await see("project-detail");
      await page.evaluate(() =>
        Object.defineProperty(navigator, "clipboard", { value: undefined }),
      );
      await click("share-project");
      await click("copy-project");
      assert.equal(
        await page.locator("output input").inputValue(),
        origin + "/projects/ruang-studio",
      );
      await test("vote").focus();
      await page.keyboard.press("Enter");
      await see("sign-in-prompt");
      await capture("sign-in");
      await page.keyboard.press("Escape");
      assert.ok(
        await test("vote").evaluate((el) => document.activeElement === el),
      );
      await account("member");
      await see("project-detail");
      if (vp === "desktop")
        await page.emulateMedia({ reducedMotion: "no-preference" });
      const detailVote = test("vote");
      await page.waitForSelector(".vote[aria-pressed=false]");
      const unpressed = await detailVote.boundingBox();
      assert.equal(await detailVote.locator("b").innerText(), "Upvote");
      assert.match(await detailVote.getAttribute("aria-label"), /^Upvote\. Dukung .*73 suara$/);
      const arrowFill = () => detailVote.locator("svg").first().evaluate(el => getComputedStyle(el).fill);
      assert.equal(await arrowFill(), "none");
      if (vp === "mobile") await detailVote.tap();
      else await click("vote");
      await page.waitForSelector(".vote[aria-pressed=true]");
      const smile = page.locator(".vote span + svg");
      if (vp === "desktop") {
        await smile.waitFor();
        await smile.waitFor({ state: "detached" });
        await page.emulateMedia({ reducedMotion: "reduce" });
      } else assert.equal(await smile.count(), 0);
      assert.deepEqual(await detailVote.boundingBox(), unpressed);
      assert.equal(await arrowFill(), "rgb(255, 255, 255)");
      await page.reload();
      await page.waitForSelector(".vote[aria-pressed=true]");
      assert.equal(await test("vote").locator("span").innerText(), "74");
      assert.equal(await detailVote.locator("b").innerText(), "Upvoted");
      assert.match(
        await test("vote").getAttribute("aria-label"),
        /^Upvoted\. Batalkan dukungan .*74 suara$/,
      );
      await detailVote.press("Enter");
      await page.waitForSelector(".vote[aria-pressed=false]");
      assert.equal(await detailVote.locator("span").innerText(), "73");
      assert.equal(await arrowFill(), "none");
      await detailVote.press("Space");
      await page.waitForSelector(".vote[aria-pressed=true]");

      await go("/?view=popular");
      await page.waitForSelector(
        "[data-testid=card-demo-site] .vote[aria-pressed=true]",
      );
      await test("card-demo-site").getByTestId("vote").press("Enter");
      await page.waitForSelector(
        "[data-testid=card-demo-site] .vote[aria-pressed=false]",
      );
      await account("logout");
      await see("featured-grid");
      await go("/submit");
      await see("login");
      await account("maker", "login");
      await see("submit-project");
      await click("account");
      await page.locator('dialog a[href="/submit"]').waitFor();
      await click("close");
      await click("submit-project");
      await see("form-error");
      assert.equal(
        await page.locator("[name=name]").getAttribute("aria-describedby"),
        "name-error",
      );
      assert.equal(
        await page.locator("[name=own]").getAttribute("aria-invalid"),
        "true",
      );
      assert.equal(
        await page.locator("[name=cover]").getAttribute("aria-required"),
        null,
      );
      await page.locator("[name=name]").fill("   ");
      assert.equal(
        await page.locator("#name-error").textContent(),
        "Isi nama karya.",
      );
      assert.ok(
        await page
          .locator("[name=name]")
          .evaluate((el) => el === document.activeElement),
      );
      const name = "Ruang Karya";
      const fill = (field, value) =>
        page.locator("[name=" + field + "]").fill(value);
      await page.waitForFunction(
        () =>
          !!customElements.get("ui-input") &&
          !!customElements.get("ui-textarea"),
      );
      await fill("name", name);
      assert.equal(await page.locator("#name-error").count(), 0);
      await page.keyboard.press("Tab");
      assert.ok(await category.evaluate((el) => el === document.activeElement));
      await cancelPicker("");
      await chooseSite();
      assert.equal(await category.inputValue(), "sites");
      const picker = page.getByLabel("Tambah foto karya", { exact: true });
      await page.locator("select:focus:not(:open)").waitFor();
      await page.keyboard.press("Tab");
      for (const name of ["url", "youtube", "tweet"]) {
        assert.ok(
          await page
            .locator("[name=" + name + "]")
            .evaluate((el) => el === document.activeElement),
        );
        await page.keyboard.press("Tab");
      }
      assert.ok(await picker.evaluate((el) => el === document.activeElement));
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        picker.press("Space"),
      ]);
      const invalid = {
        name: "broken.png",
        mimeType: "image/png",
        buffer: Buffer.from("broken"),
      };
      await page.evaluate(() => {
        const create = URL.createObjectURL,
          revoke = URL.revokeObjectURL;
        window.liveUrls = new Set();
        URL.createObjectURL = (blob) => {
          const url = create(blob);
          window.liveUrls.add(url);
          return url;
        };
        URL.revokeObjectURL = (url) => {
          window.liveUrls.delete(url);
          revoke(url);
        };
      });
      await chooser.setFiles(invalid);
      await page.locator("#photo-error").getByText(/valid/).waitFor();
      await page.evaluate(() => {
        window.encoder = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (cb) {
          cb(new Blob(["png"], { type: "image/png" }));
        };
      });
      await picker.setInputFiles("local/art/gema.webp");
      await page.getByText(/Ekspor WebP gagal/).waitFor();
      await page.evaluate(
        () => (HTMLCanvasElement.prototype.toBlob = window.encoder),
      );
      await page.evaluate(() => {
        window.activeEncodes = window.maxEncodes = 0;
        HTMLCanvasElement.prototype.toBlob = function (cb, ...args) {
          window.maxEncodes = Math.max(
            window.maxEncodes,
            ++window.activeEncodes,
          );
          window.encoder.call(
            this,
            (blob) => {
              const finish = () => {
                window.activeEncodes--;
                cb(blob);
              };
              if (window.releaseEncoder) finish();
              else window.releaseEncoder = finish;
            },
            ...args,
          );
        };
      });
      await picker.setInputFiles("local/art/saku.webp");
      await page.waitForFunction(() => !!window.releaseEncoder);
      await picker.setInputFiles("local/art/ruang.webp");
      assert.ok(await test("submit-project").isDisabled());
      assert.match(
        await page.locator("#photo-status").textContent(),
        /0 dari 2/,
      );
      await page.evaluate(() => window.releaseEncoder());
      await page.locator("#preview img").waitFor();
      await page.locator("[type=submit]:enabled").waitFor();
      assert.equal(await page.locator(".photo img").count(), 2);
      assert.deepEqual(
        await test("thumbnail").evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute("aria-label")),
        ),
        ["Foto 1, saku.webp, sampul", "Foto 2, ruang.webp"],
      );
      await picker.setInputFiles(invalid);
      await page.locator("#photo-error").getByText(/valid/).waitFor();
      assert.equal(await page.locator("#preview img").count(), 1);
      assert.equal(await test("thumbnail").count(), 2);
      await click("remove");
      await click("remove");
      assert.equal(await page.evaluate(() => window.liveUrls.size), 1);
      await click("undo");
      assert.equal(await test("thumbnail").count(), 1);
      await click("remove");
      assert.ok(await picker.evaluate((el) => el === document.activeElement));
      const original = await readFile("local/art/ruang.webp");
      const photo = Buffer.concat([
        original,
        Buffer.from("EXIF\x08\0\0\0Location"),
      ]);
      photo.writeUInt32LE(photo.length - 8, 4);
      const dropPhoto = () =>
        page.locator(".drop").evaluate((target, bytes) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(
            new File([Uint8Array.fromBase64(bytes)], "ruang.webp", {
              type: "image/webp",
            }),
          );
          target.dispatchEvent(
            new DragEvent("drop", {
              dataTransfer,
              bubbles: true,
              cancelable: true,
            }),
          );
        }, photo.toString("base64"));
      await dropPhoto();
      await page.locator("#preview img").waitFor();
      const uploads = [],
        keys = [],
        writes = [];
      page.on("request", (req) => {
        if (req.url() === origin + "/api/covers") {
          uploads.push(req.postDataBuffer());
          keys.push(req.headers()["idempotency-key"]);
          assert.equal(req.headers()["content-type"], "image/webp");
          assert.equal(req.headers()["content-disposition"], undefined);
        }
        if (req.url() === origin + "/api/projects" && req.method() === "POST")
          writes.push(req.postDataJSON());
      });
      await fill("built", "Galeri karya komunitas Indonesia");
      await fill("codex", "Codex membantu menguji navigasi keyboard.");
      await fill("url", "https://x.com/example/status/123");
      await click("own-work");
      await page.evaluate(() => scrollTo(0, 0));
      assert.equal(
        await page.locator("#preview .excerpt").textContent(),
        "Codex membantu menguji navigasi keyboard.",
      );
      await capture("submit", true);
      const ready = () => page.locator("[type=submit]:enabled").waitFor();
      const tiles = test("thumbnail");
      const selectPhoto = (i) =>
        vp === "mobile" ? tiles.nth(i).tap() : tiles.nth(i).press("Enter");
      const hostile =
        '<img src=x onerror=alert(1)>"' + "z".repeat(120) + ".webp";
      const fixture = async (name, filename = name + ".webp") => ({
        name: filename,
        mimeType: "image/webp",
        buffer: await readFile("local/art/" + name + ".webp"),
      });
      await picker.setInputFiles([
        await fixture("bakmi"),
        invalid,
        await fixture("ruang", "copy.webp"),
        await fixture("gema", hostile),
      ]);
      await ready();
      assert.equal(await tiles.count(), 3);
      assert.match(
        await page.locator("#photo-error").textContent(),
        /broken.png.*valid.*copy.webp.*sudah dipilih/,
      );
      await selectPhoto(2);
      assert.equal(
        await page.locator(".photo-name strong").textContent(),
        hostile,
      );
      assert.ok(await test("later").isDisabled());
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await picker.setInputFiles("local/art/gema.webp");
      await ready();
      await page.getByText(/sudah dipilih/).waitFor();
      await picker.setInputFiles([
        "local/art/pulang.webp",
        "local/art/langit.webp",
      ]);
      await ready();
      assert.equal(await tiles.count(), 5);
      await picker.setInputFiles([
        "local/art/saku.webp",
        "local/art/gema.webp",
      ]);
      await ready();
      assert.match(
        await page.locator("#photo-error").textContent(),
        /Maksimal enam/,
      );
      assert.ok(await picker.isDisabled());
      assert.ok(await picker.isHidden());
      assert.equal(
        await page.locator("#photo-hint").innerText(),
        "Enam foto dipilih. Hapus satu untuk menambah foto.",
      );
      await dropPhoto();
      await ready();
      assert.equal(await tiles.count(), 6);
      assert.equal(await page.evaluate(() => window.liveUrls.size), 6);
      assert.equal(await page.evaluate(() => window.maxEncodes), 1);
      assert.ok(
        await page
          .locator(".drop button:visible,.picker:visible")
          .evaluateAll((nodes) =>
            nodes.every((n) => n.offsetHeight >= 44 && n.offsetWidth >= 44),
          ),
      );
      for (let i = 5; i > 1; i--) {
        await selectPhoto(i);
        await test("remove").press("Enter");
        assert.ok(await picker.isEnabled());
      }
      const second = await page
        .locator(".photo img")
        .nth(1)
        .getAttribute("src");
      await selectPhoto(1);
      await test("earlier").press("Enter");
      assert.ok(await test("earlier").isDisabled());
      assert.ok(
        await tiles
          .first()
          .evaluate(
            (n) =>
              n === document.activeElement &&
              n.getAttribute("aria-pressed") === "true",
          ),
      );
      await test("later").press("Enter");
      await click("make-cover");
      await click("remove");
      assert.notEqual(
        await page.locator("#preview img").getAttribute("src"),
        second,
      );
      await click("undo");
      assert.equal(
        await page.locator("#preview img").getAttribute("src"),
        second,
      );
      const ordered = await page
        .locator(".photo img")
        .evaluateAll((nodes) =>
          Promise.all(
            nodes.map(async (n) =>
              new Uint8Array(
                await (await fetch(n.src)).arrayBuffer(),
              ).toBase64(),
            ),
          ),
        );
      await fill("url", "");
      await fill("youtube", "https://youtu.be/abcdefghijk?t=42");
      await fill("tweet", "https://x.com/example/status/123");
      await capture("submit-media", true);
      // Disconnect an already loaded form before any write reaches the worker.
      await ctx.setOffline(true);
      await click("submit-project");
      await page.getByText(/Koneksi terputus/).waitFor();
      await ctx.setOffline(false);
      assert.equal(uploads.length, 1);
      const offlineKey = keys.pop();
      uploads.pop();
      await throttle(true);
      let attempts = 0;
      await page.route("**/api/covers", async (route) => {
        const response = await route.fetch();
        if (++attempts === 2) {
          assert.match(await test("submit-project").innerText(), /1 dari 2/);
          await route.abort("failed");
        } else await route.fulfill({ response });
      });
      await click("submit-project");
      await page.locator("form").evaluate((form) => form.requestSubmit());
      await page.getByText(/Koneksi terputus/).waitFor({ timeout: 24000 });
      assert.equal(attempts, 2);
      assert.equal(keys[0], offlineKey);
      await page.route(
        "**/api/projects",
        async (route) => {
          await route.fetch();
          assert.match(await test("submit-project").innerText(), /Menerbitkan/);
          await route.abort("failed");
        },
        { times: 1 },
      );
      await click("submit-project");
      assert.ok(await test("submit-project").isDisabled());
      await page
        .getByText(/Status terbit belum pasti/)
        .waitFor({ timeout: 24000 });
      await throttle(false);
      assert.equal(await page.locator("[name=name]").inputValue(), name);
      assert.ok(await page.locator("[name=name]").isDisabled());
      assert.ok(await test("remove").isDisabled());
      assert.equal(attempts, 3);
      await click("submit-project");
      await see("project-detail");
      assert.equal(await page.locator("h1").innerText(), name);
      assert.equal(await page.locator(".reading > h3").count(), 2);
      assert.equal(
        (
          await db
            .prepare(
              "SELECT count(*) n FROM projects WHERE name=? AND category='sites'",
            )
            .bind(name)
            .first()
        ).n,
        1,
      );
      assert.equal(
        (await (await mf.getR2Bucket("COVERS")).list()).objects.length,
        vp === "desktop" ? 2 : 4,
      );
      const ownerLink = await page
        .locator(".detail .maker")
        .getAttribute("href");
      await click("account");
      assert.equal(
        await page
          .getByRole("link", { name: "Profil saya" })
          .getAttribute("href"),
        ownerLink,
      );
      await click("close");
      assert.equal(uploads.length, 3);
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[0], writes[1]);
      assert.ok(!JSON.stringify(writes).includes(".webp"));
      assert.equal(writes[0].cover, writes[0].photos[0]);
      assert.equal(
        await page.locator(".art").getAttribute("src"),
        writes[0].cover,
      );
      assert.notEqual(keys[0], keys[1]);
      assert.equal(keys[1], keys[2]);
      assert.deepEqual(uploads[1], uploads[2]);
      for (const [i, key] of writes[0].photos.entries()) {
        assert.equal(uploads[i].toString("base64"), ordered[i]);
        const saved = await (await mf.getR2Bucket("COVERS")).get(key);
        assert.deepEqual(Buffer.from(await saved.arrayBuffer()), uploads[i]);
      }
      for (const bytes of uploads)
        assert.equal(bytes.toString("ascii", 8, 16), "WEBPVP8 ");
      assert.ok(
        uploads[0].length > 0 &&
          uploads[0].length <= 3145728 &&
          !uploads[1].includes("Location") &&
          !uploads[1].includes("EXIF"),
      );
      console.log(
        vp,
        "clean cover bytes",
        uploads[0].length,
        "uploads",
        uploads.length,
      );

      const project = new URL(page.url()).pathname;
      const guest = await browser.newPage({
        viewport: { width, height },
        ...mobile,
      });
      try {
        const providers = [];
        await guest.route(
          /https:\/\/(www.youtube-nocookie.com|platform.twitter.com)\//,
          (route) => {
            providers.push(route.request().url());
            return route.fulfill({
              status: 403,
              contentType: "text/html",
              body: "Konten eksternal diblokir untuk pengujian.",
            });
          },
        );
        await guest.goto(origin + project + "?private=hidden");
        await guest.getByTestId("project-detail").waitFor();
        assert.deepEqual(providers, []);
        assert.equal(
          await guest.locator("#youtube a").getAttribute("href"),
          "https://youtu.be/abcdefghijk?t=42",
        );
        assert.equal(
          await guest.locator("#tweet a").getAttribute("href"),
          "https://x.com/example/status/123",
        );
        const intent = new URL(
          await guest.locator(".intent").getAttribute("href"),
        );
        assert.equal(intent.searchParams.get("url"), origin + project);
        const cover = await guest.locator(".art").getAttribute("src");
        await guest.getByTestId("next-photo").press("Enter");
        await guest.waitForFunction(
          (old) => document.querySelector(".art").getAttribute("src") !== old,
          cover,
        );
        for (const key of ["youtube", "tweet"]) {
          await guest.getByTestId("load-" + key).press("Enter");
          await guest.locator("#" + key + " iframe").waitFor();
          await guest.locator("#" + key + " a").waitFor();
          await guest.waitForLoadState("networkidle");
        }
        assert.deepEqual(providers, [
          "https://www.youtube-nocookie.com/embed/abcdefghijk",
          "https://platform.twitter.com/embed/Tweet.html?id=123&dnt=true",
        ]);
        await guest.screenshot({
          path: task + "/detail-media__" + vp + "__after.png",
          fullPage: true,
        });
      } finally {
        await guest.close();
      }
      await go("/?view=latest");
      await see("latest-grid");
      assert.equal(await page.locator("article h2").first().innerText(), name);
      await account("logout");
      await see("featured-grid");
      await account("organizer");
      await see("featured-grid");
      await go(project);
      await click("feature");
      await see("unfeature");

      await page.getByRole("link", { name: "Lihat koleksi" }).click();
      await see(
        "card-" + (await (await fetch(origin + "/api" + project)).json()).id,
      );
      assert.equal(await page.locator("article h2").first().innerText(), name);
      await go(project);
      await click("unfeature");
      await see("feature");
      await go("/featured");
      await see("featured-grid");
      assert.equal(await page.locator("article").count(), 6);
      await db.exec("DELETE FROM projects WHERE owner='maker'");
      await db.exec(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<43) INSERT INTO projects SELECT 'extra-'||i,'test',i,'','Sample','Test','other','/art/gema.webp','Built','Codex','','','',0,0 FROM n",
      );
      await backfill(db);
      await go("/featured");
      await see("featured-grid");
      assert.equal(await page.locator("article").count(), 24);
      await page.evaluate(() => (window.proof = 1));
      await page.locator(".pager a").click();
      await page.waitForURL("**/featured?page=2");
      await see("featured-grid");
      assert.equal(await page.locator("article").count(), 24);
      await page.waitForSelector("#results[aria-busy=false]");
      assert.equal(await page.evaluate(() => window.proof), 1);
      assert.equal(await page.locator(".lead").count(), 0);
      await db.exec(
        "UPDATE projects SET name='<img src=x>\u2605'||printf('%090d',0) WHERE id='extra-1'",
      );
      await go("/projects/extra-1");
      await see("project-detail");
      assert.equal(await page.locator("h1 img").count(), 0);
      assert.ok(
        await page
          .locator("h1")
          .evaluate(
            (h) =>
              h.textContent.startsWith("<img") &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
      );
      await db.exec("DELETE FROM projects WHERE owner='test'");
      await ctx.close();
    }
  } finally {
    if (normal !== server) await normal.mf.dispose();
  }
} finally {
  await browser?.close();
  await mf.dispose();
  await writeFile(
    task + "/browser-errors.json",
    JSON.stringify(errors, null, 2),
  );
  console.log("Browser and Worker closed; errors:", errors);
}
assert.ok(
  errors.every(
    ([, url, msg]) =>
      (url.includes("/api/projects") && msg === "net::ERR_FAILED") ||
      (url.endsWith("/api/covers") &&
        msg === "net::ERR_INTERNET_DISCONNECTED") ||
      String(msg).includes("ERR_INTERNET_DISCONNECTED") ||
      String(msg).includes("400") ||
      String(msg).includes("404") ||
      String(msg).includes("net::ERR_FAILED"),
  ),
);

if (!baseline && !loader && !process.env.GALLERY_SKIP_OWNER)
  await import("./owner-browser.mjs");

async function checkSingleCover(page, origin) {
  const held = Promise.withResolvers();
  await page.route(
    "**/art/ruang.webp",
    async (route) => {
      await held.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.route(
    "**/api/projects/ruang-studio",
    async (route) => {
      const data = await (await route.fetch()).json();
      await route.fulfill({ json: { ...data, url: "https://example.org" } });
    },
    { times: 1 },
  );
  await page.goto(origin + "/projects/ruang-studio", {
    waitUntil: "domcontentloaded",
  });
  const vote = page.getByTestId("vote");
  const website = page.getByRole("link", { name: "Buka karya" });
  const share = page.getByTestId("share-project");
  const actions = [vote, website, share];
  const boxes = () => Promise.all(actions.map(action => action.boundingBox()));
  const cover = page.locator(".stage img");
  let before;
  try {
    await website.waitFor();
    assert.equal(await cover.evaluate((img) => img.complete), false);
    before = await boxes();
    const [v, w, s] = before;
    assert.ok(v.x < w.x && w.x < s.x && v.width > w.width && v.width > s.width);
    assert.ok(before.every(box => box.y === v.y && box.height === 48));
    assert.equal(await vote.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(20, 88, 229)");
    assert.equal(await website.getAttribute("href"), "https://example.org");
    assert.equal(await website.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await website.getAttribute("target"), "_blank");
    assert.equal(await share.getAttribute("aria-label"), "Bagikan");
    await page.getByTestId("share-project").tap();
    await page.getByTestId("copy-project").waitFor();
    await page.locator("h1").tap();
    await page.getByTestId("copy-project").waitFor({ state: "hidden" });
  } finally {
    held.resolve();
  }
  await cover.evaluate((img) => img.decode());
  const after = await boxes();
  assert.deepEqual(after, before);
  for (const [i, action] of actions.entries()) {
    assert.ok(await action.evaluate(
      (el, box) => el.contains(document.elementFromPoint(
        box.x + box.width / 2, box.y + box.height / 2,
      )),
      before[i],
    ));
  }
  console.log("mobile held cover CTA", before, after);
  const viewport = page.viewportSize();
  await page.setViewportSize({ ...viewport, width: 320 });
  await vote.locator("span").evaluate(el => { el.textContent = "12345678"; });
  assert.ok(await vote.evaluate(el => el.scrollWidth <= el.clientWidth &&
    document.documentElement.scrollWidth <= innerWidth));
  assert.ok((await vote.boundingBox()).width > (await website.boundingBox()).width);
  await page.setViewportSize(viewport);
}

// Use native decoding for all three aspect ratios. Gate one completion to make
// the race deterministic, then reject one decode to exercise recovery.
async function checkMixedPhotos(page, origin, vp) {
  const urls = ["/test-wide.png", "/test-tall.png", "/test-square.png"];
  const images = await page.evaluate(() =>
    [
      [945, 630],
      [540, 960],
      [640, 640],
    ].map(([w, h]) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d").fillRect(0, 0, w, h);
      return c.toDataURL().split(",")[1];
    }),
  );
  const route = /\/test-(wide|tall|square)\.png$/;
  const provider = "https://x.com/gallery/status/123";
  await page.route(route, (r) =>
    r.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        images[urls.indexOf(new URL(r.request().url()).pathname)],
        "base64",
      ),
    }),
  );
  await page.route(
    "**/api/projects/langit-nusantara",
    async (r) => {
      const data = await (await r.fetch()).json();
      await r.fulfill({
        json: {
          ...data,
          cover: urls[0],
          photos: urls,
          url: provider,
          tweet: "123",
        },
      });
    },
    { times: 1 },
  );
  await page.goto(origin + "/projects/demo-game?private=hidden");
  const test = (id) => page.getByTestId(id);
  const stage = page.locator(".stage");
  await stage.waitFor();
  await page.locator(".art").evaluate((i) => i.decode());
  assert.equal(page.url(), origin + "/projects/langit-nusantara");
  assert.equal(await test("share-project").innerText(), "Bagikan");
  assert.ok((await test("vote").boundingBox()).y < (await test("load-tweet").boundingBox()).y);
  assert.equal(await page.locator(".reading .primary").count(), 0);
  await test("share-project").click();
  assert.equal(await test("copy-project").innerText(), "Salin tautan");
  const panel = await page.locator("#share-panel").boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= page.viewportSize().width);
  const compose = page.getByRole("link", { name: "Bagikan ke X" });
  assert.equal(await compose.innerText(), "Bagikan ke X");
  assert.equal(
    new URL(await compose.getAttribute("href")).searchParams.get("url"),
    page.url(),
  );
  await page.keyboard.press("Escape");
  assert.equal(await page.locator('a[href="' + provider + '"]').count(), 1);
  assert.equal(await page.locator("iframe").count(), 0);
  const bounds = () =>
    page.evaluate(() =>
      [".stage", ".steps", ".support"].map((s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return [r.x, r.y + scrollY, r.width, r.height];
      }),
    );
  const initial = await bounds();
  await page.evaluate(() => {
    window.shifts = [];
    new PerformanceObserver((list) =>
      window.shifts.push(...list.getEntries().map((e) => e.value)),
    ).observe({ type: "layout-shift" });
    const decode = HTMLImageElement.prototype.decode;
    let first = true;
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this);
      if (first) {
        first = false;
        await new Promise((resolve) => (window.releasePhoto = resolve));
      } else if (window.breakPhoto) {
        window.breakPhoto = false;
        throw Error("decode");
      }
    };
  });
  const verify = async (i) => {
    await page.locator('.art[src="' + urls[i] + '"]').waitFor();
    assert.equal(await stage.getAttribute("href"), origin + urls[i]);
    assert.equal(
      await page.locator(".steps span").innerText(),
      "Foto " + (i + 1) + " dari 3",
    );
    assert.equal(
      await page
        .locator(".thumbnail[aria-pressed=true]")
        .getAttribute("data-testid"),
      "thumbnail-" + i,
    );
    assert.ok(
      await page.locator(".art").evaluate((img, index) => {
        const r = img.getBoundingClientRect();
        return (
          img.alt.startsWith("Foto " + (index + 1) + " · ") &&
          Math.abs(r.width / r.height - img.naturalWidth / img.naturalHeight) <
            0.001 &&
          (index !== 1 ||
            r.width > innerWidth * (innerWidth > 980 ? 0.23 : 0.53))
        );
      }, i),
    );
    assert.deepEqual(await bounds(), initial);
  };
  await test("next-photo").press("Enter");
  await page.waitForFunction(() => !!window.releasePhoto);
  await test("next-photo").press("Enter");
  await verify(2);
  await page.evaluate(() => window.releasePhoto());
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await verify(2);
  await test("prev-photo").press("Enter");
  await verify(1);
  assert.equal(await page.locator(".outgoing").count(), 0);
  await page.evaluate(() => (window.breakPhoto = true));
  await test("thumbnail-0").click();
  await test("retry-photo").waitFor();
  await verify(1);
  await test("retry-photo").press("Enter");
  await verify(0);
  assert.ok(
    await test("thumbnail-0").evaluate((b) => b === document.activeElement),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await test("thumbnail-1").click();
  const samples = await page.evaluate(async () => {
    const frames = [];
    for (let i = 0; i < 7; i++) {
      await new Promise(requestAnimationFrame);
      frames.push(
        Number(getComputedStyle(document.querySelector(".art")).opacity),
      );
    }
    return frames;
  });
  assert.ok(samples.some((x) => x > 0 && x < 1));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".outgoing").waitFor({ state: "detached" });
  await verify(1);
  await test("thumbnail-1").press("ArrowRight");
  await verify(2);
  assert.equal(await page.locator(".outgoing").count(), 0);
  assert.ok(
    await test("thumbnail-2").evaluate((b) => b === document.activeElement),
  );
  const shifts = await page.evaluate(() => window.shifts);
  assert.deepEqual(shifts, []);
  console.log(
    vp,
    "mixed photo bounds",
    initial,
    "opacity",
    samples,
    "shifts",
    shifts,
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await test("share-project").click();
  await test("copy-project").click();
  assert.equal(
    await page.locator("output input").inputValue(),
    origin + "/projects/langit-nusantara",
  );
  await page.unroute(route);
}
