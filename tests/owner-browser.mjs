import { chromium } from "playwright";
import assert from "node:assert/strict";
import { start } from "../local/runtime.mjs";
import { mkdir, readFile } from "node:fs/promises";
const task = process.env.GALLERY_SCREENSHOTS || ".wrangler/gallery-browser";
await mkdir(task, { recursive: true });
const { origin, mf } = await start();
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

  for (const [vp, { width, height, ...mobile }] of Object.entries(viewports)) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      ...mobile,
      reducedMotion: "reduce",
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
        path: task + "/" + name + "__" + vp + "__after.png",
        fullPage,
        animations: "disabled",
      });
      console.log(vp, name);
    };
    const account = async (name, control = "account") => {
      await click(control);
      await Promise.all([page.waitForEvent("domcontentloaded"), click(name)]);
    };
    await go("/submit");
    await see("login");
    await capture("signed-out", true);
    await account("maker", "login");
    await see("submit-project");
    await page.waitForFunction(() => !!customElements.get("ui-input"));
    const input = (k) => page.locator("[name=" + k + "]");
    const fill = (k, v) => input(k).fill(v);
    const name = "Peta Cerita " + vp;
    await fill("name", name);
    await input("category").selectOption("sites");
    await fill(
      "built",
      "Jelajahi cerita warga dari berbagai kota di Indonesia lewat peta interaktif.",
    );
    await fill(
      "codex",
      "Codex membantu menguji navigasi keyboard dan menyusun tampilan peta.",
    );
    await fill("youtube", "https://youtu.be/abcdefghijk?t=42");
    await fill("tweet", "https://x.com/example/status/123?s=20");
    await fill("tools", "TypeScript");
    await fill("challenge", "Menjaga peta tetap cepat.");
    await input("cover").setInputFiles([
      "local/art/ruang.webp",
      "local/art/gema.webp",
    ]);
    await test("thumbnail").nth(1).waitFor();
    await input("own").check();
    await capture("publish", true);
    await click("submit-project");
    await see("project-detail");
    const url = page.url();
    await click("account");
    await page.getByRole("link", { name: "Profil saya" }).click();
    await see("portfolio-grid");
    await capture("profile", true);
    await page.getByRole("link", { name, exact: true }).click();
    await see("project-detail");
    assert.equal(page.url(), url);
    await capture("owned", true);
    const openEditor = async () => {
      await test("edit-project").press("Enter");
      await see("submit-project");
      assert.equal(page.url(), origin + "/projects/" + initial.id + "/edit");
      assert.ok(
        await page
          .locator("h1")
          .evaluate((el) => el === document.activeElement),
      );
    };
    const projectURL = url.replace("/projects/", "/api/projects/");
    const read = () => ctx.request.get(projectURL).then((r) => r.json());
    const initial = await read();
    const uploads = [],
      writes = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/covers"))
        uploads.push(r.url());
      if (r.method() === "PUT") writes.push(r.postDataJSON());
    });
    await ctx.addInitScript(() => {
      window.encodes = 0;
      const encode = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        window.encodes++;
        return encode.apply(this, args);
      };
    });
    await openEditor();
    assert.equal(await input("url").inputValue(), "");
    assert.equal(
      await input("tweet").inputValue(),
      "https://x.com/example/status/123?s=20",
    );
    assert.equal(
      await input("youtube").inputValue(),
      "https://youtu.be/abcdefghijk?t=42",
    );
    assert.deepEqual(
      await page
        .locator(".photo img")
        .evaluateAll((els) => els.map((x) => x.getAttribute("src"))),
      initial.photos,
    );
    await capture("editor", true);
    await fill("name", "Batal");
    await page.getByRole("link", { name: "Batal", exact: true }).click();
    await see("project-detail");
    assert.deepEqual(await read(), initial);
    await openEditor();
    await fill("name", "Draf saya");
    const other = await ctx.newPage();
    await other.goto(url + "/edit");
    await other.locator("[name=name]").fill("Versi terbaru");
    assert.equal(await other.evaluate(() => window.encodes), 0);
    await other.getByTestId("submit-project").click();
    await other.getByTestId("project-detail").waitFor();
    await other.close();
    await click("submit-project");
    const reload = page.getByRole("link", { name: "Muat versi terbaru" });
    await reload.waitFor();
    assert.equal(await input("name").inputValue(), "Draf saya");
    assert.equal(await test("submit-project").count(), 0);
    await capture("conflict", true);
    await reload.click();
    await see("submit-project");
    assert.equal(await input("name").inputValue(), "Versi terbaru");
    assert.equal(uploads.length, 0);
    await click("remove");
    await click("undo");
    await test("thumbnail").nth(1).click();
    await click("earlier");
    await click("later");
    await input("cover").setInputFiles([
      {
        name: "saku.webp",
        mimeType: "image/webp",
        buffer: await readFile("local/art/saku.webp"),
      },
      { name: "bad.webp", mimeType: "image/webp", buffer: Buffer.from("bad") },
    ]);
    await test("thumbnail").nth(2).waitFor();
    await page.locator("#photo-error").waitFor();
    await test("thumbnail").nth(2).click();
    await click("make-cover");
    const finalName = "Peta Cerita · Indonesia <img onerror=alert(1)> " + vp;
    await fill("name", finalName);
    await fill(
      "built",
      "Rute perjalanan dan cerita warga. " +
        "Indonesian and English. ".repeat(35),
    );
    await input("category").selectOption("apps");
    for (const k of ["youtube", "tweet", "tools", "challenge"])
      await fill(k, "");
    await fill("url", "https://example.org/karya");
    assert.equal(await page.evaluate(() => window.encodes), 1);
    await capture("mixed", true);
    await page.route(
      origin + "/api/projects/" + initial.id,
      async (route) => {
        if (route.request().method() !== "PUT") return route.continue();
        const result = await route.fetch();
        assert.equal(result.status(), 200);
        await route.abort("timedout");
      },
      { times: 1 },
    );
    await throttle(true);
    await test("submit-project").evaluate((el) => {
      el.click();
      el.click();
    });
    await page
      .getByText(/Status penyimpanan belum pasti/)
      .waitFor({ timeout: 30000 });
    await throttle(false);
    await click("submit-project");
    await see("project-detail");
    await page.reload();
    await see("project-detail");
    assert.equal(page.url(), url);
    assert.equal(await page.locator("h1").innerText(), finalName);
    assert.equal(await page.locator("h1 img").count(), 0);
    assert.equal(uploads.length, 1);
    assert.equal(writes.length, 3);
    assert.deepEqual(writes[1], writes[2]);
    const saved = await read();
    assert.equal(saved.revision, 2);
    assert.equal(saved.category, "apps");
    assert.deepEqual(saved.photos.slice(1), initial.photos);
    assert.equal(saved.cover, saved.photos[0]);
    assert.equal(saved.photos.length, 3);
    assert.equal(saved.tools + saved.challenge, "");
    assert.ok(!saved.youtube && !saved.tweet);
    await capture("saved", true);
    await openEditor();
    for (let i = 0; i < 3; i++) await click("remove");
    await click("submit-project");
    await see("project-detail");
    const withoutPhotos = await read();
    assert.deepEqual(withoutPhotos.photos, []);
    assert.equal(withoutPhotos.cover, "/dots/community-dots.webp");
    await openEditor();
    await input("cover").setInputFiles("local/art/langit.webp");
    await test("thumbnail").waitFor();
    await click("submit-project");
    await see("project-detail");
    const replaced = await read();
    assert.equal(replaced.photos.length, 1);
    assert.ok(!saved.photos.includes(replaced.cover));
    await openEditor();
    await ctx.clearCookies();
    await click("submit-project");
    await page.getByText(/Sesi berakhir/).waitFor();
    await page.reload();
    await see("login");
    await account("member", "login");
    await page.getByText(/Hanya pemilik/).waitFor();
    assert.equal(await test("submit-project").count(), 0);
    await page.goto(url);
    await see("project-detail");
    assert.equal(await test("edit-project").count(), 0);
    await account("logout");
    await see("featured-grid");
    assert.equal(await test("account").innerText(), "Masuk");
    console.log(
      vp,
      "owner lifecycle, stale draft, mixed media, 1 upload, timeout replay, replacement and session expiry OK",
    );
    await ctx.close();
  }
} finally {
  await browser?.close();
  await mf.dispose();
  console.log("Owner browser and Worker closed", errors);
}
assert.ok(errors.every(([, url, msg]) => /409|401|ERR_TIMED_OUT/.test(msg)));
