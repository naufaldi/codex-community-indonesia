import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
export async function checkLoader({
  page,
  origin,
  normal,
  baseline,
  capture,
  go,
  see,
  click,
  throttle,
  vp,
}) {
  // Compare an earlier HTML/CSS pair without replacing the working tree.
  const before = process.env.GALLERY_LOADER_BASELINE;
  if (baseline && before) {
    const html = (
      await readFile(before + "/src/web/index.html", "utf8")
    ).replace(
      "<!--sprite-->",
      await readFile("src/web/meetup-mascots.svg", "utf8"),
    );
    for (const host of [origin, normal]) {
      await page.route(host + "/**", (r) => {
        if (r.request().resourceType() === "document")
          return r.fulfill({
            contentType: "text/html; charset=utf-8",
            body: html,
          });
        if (r.request().url() === host + "/style.css")
          return r.fulfill({
            path: before + "/src/web/style.css",
            contentType: "text/css",
          });
        return r.fallback();
      });
    }
  }
  const posters = ["alfred", "iggy", "felipe", "todd"].map(
    (name) => "/dots/poster-" + name + ".webp",
  );
  const images = new Set();
  let posterRequests = 0;
  page.on("request", (r) => {
    if (r.resourceType() !== "image") return;
    const url = new URL(r.url());
    images.add(url.origin === origin ? url.pathname + url.search : url.href);
    if (posters.includes(url.pathname)) posterRequests++;
  });
  await page.route("https://cdn.jsdelivr.net/**", (r) =>
    r.fulfill({ contentType: "text/javascript", body: "" }),
  );
  const hold = async (pattern) => {
    const hit = Promise.withResolvers(),
      gate = Promise.withResolvers();
    await page.route(
      pattern,
      async (r) => {
        hit.resolve();
        await gate.promise;
        await r.continue();
      },
      { times: 1 },
    );
    return { hit: hit.promise, release: gate.resolve };
  };
  const list = "**/api/projects?*";
  const session = await hold("**/api/session"),
    gallery = await hold(list);
  await throttle(true);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await go("/");
  await session.hit;
  const dots = page.locator(baseline ? ".dots-wave i" : ".dots-wave img");
  const idle = async () => {
    assert.equal(
      await page.locator(".dots-loader,[aria-busy=true]").count(),
      0,
    );
    assert.equal(
      await page.evaluate(
        () =>
          document.getAnimations().filter((a) => a.animationName === "dots-hop")
            .length,
      ),
      0,
    );
  };
  const checkWave = async (size) => {
    assert.deepEqual(
      await dots.evaluateAll(async (els) =>
        Promise.all(
          els.map(async (el) => {
            await el.decode();
            if (!el.naturalWidth || el.naturalWidth !== el.naturalHeight)
              throw Error("Missing or non-square poster");
            return el.getAttribute("src");
          }),
        ),
      ),
      posters,
    );
    const label = page.locator(".dots-loader > span:last-child");
    const bounds = await label.boundingBox();
    const beats = [];
    for (let i = 0; i < posters.length; i++) {
      const beat = await dots.evaluateAll(
        (els, time) =>
          els.map((el) => {
            const a = el.getAnimations()[0];
            a.pause();
            a.currentTime = time;
            const rect = el.getBoundingClientRect();
            const row = el.closest(".dots-loader").getBoundingClientRect();
            if (
              rect.top < row.top ||
              rect.bottom > row.bottom ||
              Math.abs(rect.width - rect.height) > 0.01 ||
              rect.left < 0 ||
              rect.right > innerWidth
            )
              throw Error("Poster outside loader or distorted");
            return (
              new DOMMatrix(getComputedStyle(el).transform).m42 / rect.height
            );
          }),
        1420 * 0.22 + i * 105,
      );
      assert.equal(beat.indexOf(Math.min(...beat)), i);
      assert(Math.abs(beat[i] + 0.17) < 0.001);
      beats.push(beat.map((v) => Math.round(v * 100)));
      assert.deepEqual(await label.boundingBox(), bounds);
    }
    assert.equal((await dots.first().boundingBox()).width, size);
    console.log(vp, size, "wave displacement %", beats);
  };
  assert.equal(await dots.count(), baseline ? 3 : 4);
  if (!baseline) {
    assert(await page.getByTestId("account").isDisabled());
    assert.equal(await page.locator("[role=status]").count(), 1);
    assert.equal(
      await page.locator(".dots-loader[aria-hidden=true] img").count(),
      4,
    );
    const centerOffset = await page.locator(".dots-loader").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const main = el.parentElement.getBoundingClientRect();
      return Math.abs(box.left + box.right - main.left - main.right) / 2;
    });
    assert(centerOffset <= 2);
    await checkWave(50);
  }
  const initialRequests = posterRequests;
  await capture("startup");
  if (baseline) session.release();
  await gallery.hit;
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (!baseline) {
    assert.deepEqual(
      await dots.evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).animationName),
      ),
      posters.map(() => "none"),
    );
    assert.equal(
      await dots.evaluateAll((els) =>
        els.every(
          (el) =>
            el.complete &&
            el.naturalWidth > 0 &&
            el.getBoundingClientRect().width > 0,
        ),
      ),
      true,
    );
    assert.equal(await page.locator("#status").count(), 1);
    assert.equal(await page.locator("[aria-busy=true] #status").count(), 0);
  }

  gallery.release();
  await see("featured-grid");
  if (!baseline) {
    await idle();
    assert(await page.getByTestId("vote").first().isDisabled());
    assert.equal(await page.locator(".vote[aria-pressed]").count(), 0);
    await page
      .locator(".cover img")
      .first()
      .evaluate((i) => i.decode());
    await page.getByTestId("popular").focus();
    session.release();
    await page.locator(".vote:enabled").first().waitFor();
    assert(
      await page
        .getByTestId("popular")
        .evaluate((el) => el === document.activeElement),
    );
  }
  await throttle(false);

  const gridBounds = await page.getByTestId("featured-grid").boundingBox();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const refresh = await hold(list);
  const popular = page.getByTestId("popular");
  await popular.focus();
  await popular.press("Enter");
  await refresh.hit;
  await page.waitForTimeout(220);
  if (!baseline) {
    await see("featured-grid");
    await checkWave(21);
    assert.equal(posterRequests, initialRequests, "refresh reused the posters");
    const bar = await page.locator(".toolbar").boundingBox();
    const indicator = await page.locator(".refreshing").boundingBox();
    assert.deepEqual(
      await page.getByTestId("featured-grid").boundingBox(),
      gridBounds,
    );
    assert.equal(indicator.height, 40);
    assert(indicator.y >= bar.y + bar.height - 0.1);
    assert(indicator.y + indicator.height <= gridBounds.y + 0.1);
    assert.equal(await page.locator("#status").textContent(), "Memuat karya…");
    assert(await popular.evaluate((a) => a === document.activeElement));
    console.log(
      vp,
      "toolbar bottom, loader top/bottom, unchanged cards top",
      bar.y + bar.height,
      indicator.y,
      indicator.y + indicator.height,
      gridBounds.y,
    );
  }
  await capture("refresh");
  await page.emulateMedia({ reducedMotion: "reduce" });
  refresh.release();
  await see("popular-grid");
  assert(await popular.evaluate((a) => a === document.activeElement));
  await page.route(list, (r) => r.abort("failed"), { times: 1 });
  await click("latest");
  await see("load-error");

  await click("retry");
  await see("latest-grid");
  if (!baseline) {
    await idle();
    await page.evaluate(() => {
      window.flashes = 0;
      new MutationObserver((records) => {
        for (const r of records)
          for (const n of r.addedNodes)
            if (n.matches?.(".dots-loader")) window.flashes++;
      }).observe(document.querySelector("main"), { childList: true });
    });
    await click("popular");
    await see("popular-grid");
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => window.flashes), 0);
    const old = await hold(list);
    await click("latest");
    await old.hit;
    await click("featured");
    await see("featured-grid");
    const completed = page.waitForResponse((r) =>
      r.url().includes("view=latest"),
    );
    old.release();
    await (await completed).finished();
    await page.waitForTimeout(180);
    await see("featured-grid");
    await idle();
    await page.goBack();
    await see("latest-grid");
    await page.locator("#category").selectOption("games");
    await page.locator("#results[aria-busy=false]").waitFor();
    assert(page.url().includes("category=games"));
  }
  const id = (
    await (
      await page.request.get(origin + "/api/projects?view=featured")
    ).json()
  ).items[0].creatorId;
  const profile = await hold("**/api/creators/*");
  await go("/creators/" + id);
  await profile.hit;
  if (!baseline)
    assert.equal(await page.locator("#status").textContent(), "Memuat profil…");

  profile.release();
  await see("portfolio-grid");
  console.log(vp, "images", [...images]);
  assert(
    [...images].every(
      (p) =>
        p.startsWith("/art/") ||
        p === "/dots/community-dots.webp" ||
        (baseline
          ? p === "/dots/poster-felipe.webp"
          : p === "/dots/codex-id-dot.svg" || posters.includes(p)),
    ),
  );
  if (!baseline) {
    await idle();
    for (const [path, pattern, done] of [
      ["/featured", list, "featured-grid"],
      ["/projects/demo-game", "**/api/projects/langit-nusantara", "project-detail"],
      ["/submit", "**/api/session", "login"],
      ["/projects/demo-game/edit", "**/api/session", "login"],
    ]) {
      const request = await hold(pattern);
      await go(path);
      await request.hit;
      assert(await dots.first().isVisible());
      request.release();
      await see(done);
      await idle();
    }
    await go("/projects/missing");
    await see("not-found");
    await idle();
    await page.route(
      "**/api/session",
      (r) => r.fulfill({ json: { maker: "Nusantara".repeat(12) } }),
      { times: 1 },
    );
    const project = await hold("**/api/projects/demo-game");
    await go("/projects/demo-game/edit");
    await project.hit;
    assert(await dots.first().isVisible());
    project.release();
    await page.getByText("Hanya pemilik", { exact: false }).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await idle();
    const missing = await hold(list);
    const blockPoster = (r) => r.fulfill({ status: 404, body: "" });
    await page.route("**/dots/poster-*.webp", blockPoster);
    await go("/");
    await missing.hit;
    try {
      await page.waitForFunction(() => {
        const posters = [...document.querySelectorAll(".dots-wave img")];
        return (
          posters.length === 4 &&
          posters.every(
            (img) =>
              img.complete &&
              !img.naturalWidth &&
              img.alt === "" &&
              getComputedStyle(img).backgroundImage.includes("radial-gradient"),
          )
        );
      });
      const label = page.locator(".dots-loader > span:last-child");
      assert(await label.isVisible());
      assert.equal(await label.innerText(), "Memuat karya…");
    } finally {
      await page.unroute("**/dots/poster-*.webp", blockPoster);
      missing.release();
    }
    await see("featured-grid");
    await idle();
    await page.route("**/api/session", (r) => r.abort("failed"), { times: 1 });
    await go("/");
    await see("featured-grid");
    await idle();
    await page.locator("#account-error").waitFor({ state: "attached" });
    assert.equal(await page.locator("#account-error").count(), 1);
    console.log(
      vp,
      "routes, focus, latest response, history, fast refresh, retry passed",
    );
  }

  const key = "pk_test_" + btoa("stub.invalid$");
  let mode = "blocked",
    reads = 0,
    writes = 0;
  await page.route(normal + "/art/*", (r) =>
    r.fulfill({ path: "local" + new URL(r.request().url()).pathname }),
  );
  await page.route(normal + "/api/session", (r) =>
    r.fulfill({
      json: {
        publishableKey: key,
        ...(r.request().headers().authorization ? { maker: "Ayu" } : {}),
      },
    }),
  );
  await page.route("https://stub.invalid/**", (r) => {
    if (mode === "blocked") return r.abort("failed");
    const stub = (mode) => {
      window.calls = 0;
      window.Clerk = {
        load: async () => {
          if (mode === "load") await new Promise(() => {});
        },
        addListener() {},
        openSignIn() {
          window.opened = true;
        },
        session:
          mode === "healthy"
            ? null
            : {
                id: "stub",
                async getToken() {
                  window.calls++;
                  if (
                    mode === "race" ||
                    (window.calls === 1 && mode !== "initial")
                  )
                    return "test";
                  if (mode === "vote" && window.calls === 2) return "test";
                  if (mode === "stall" || mode === "initial")
                    return new Promise(() => {});
                  throw Error("offline");
                },
              },
      };
    };
    return r.fulfill({
      contentType: "text/javascript",
      body: "(" + stub + ")(" + JSON.stringify(mode) + ")",
    });
  });
  await page.route(normal + "/api/projects**", async (r) => {
    if (r.request().method() !== "GET") {
      writes++;
      return r.abort();
    }
    reads++;
    assert(!r.request().headers().authorization);
    if (
      ["vote", "stall", "reject", "race"].includes(mode) ||
      r.request().url().endsWith("/demo-game")
    ) {
      const response = await page.request.get(
        r.request().url().replace(normal, origin),
      );
      return r.fulfill({ response });
    }
    await r.continue();
  });
  await page.route(normal + "/api/viewer?*", (r) => {
    assert(r.request().headers().authorization);
    const ids = new URL(r.request().url()).searchParams.getAll("id");
    return r.fulfill({
      json: ids.map((id) => ({ id, voted: 0, votes: 3, canEdit: 0 })),
    });
  });
  const visit = (path) =>
    page.goto(normal + path, { waitUntil: "domcontentloaded" });
  const unavailable = async (control = "account") => {
    await page.locator("#account-error").waitFor({ state: "attached" });
    await idle();
    assert.equal(await page.locator("#account-error").count(), 1);
    assert.equal(
      await page.getByTestId(control).innerText(),
      control === "login" ? "Coba lagi" : "Muat akun",
    );
  };
  const recover = async (control) => {
    await unavailable(control);
    mode = "healthy";
    await Promise.all([page.waitForEvent("domcontentloaded"), click(control)]);
    await see(control);
    if (control === "account") await see("empty-results");
    assert.equal(await page.locator("#account-error").count(), 0);
    await click(control);
    await page.waitForFunction(() => window.opened);
  };
  await visit("/submit");
  await see("login");
  await capture("recovery");
  assert.equal(await page.getByTestId("account").count(), 0);
  await recover("login");
  mode = "reject";
  await visit("/");
  await see("featured-grid");
  await unavailable();
  await capture("public");
  console.log(
    vp,
    "second token rejected",
    await page.evaluate(() => window.calls),
    "token attempts",
    reads,
    "public GETs",
  );
  assert.equal(reads, 1);
  if (baseline) return;
  await recover("account");
  mode = "stall";
  await visit("/");
  await see("featured-grid");
  await unavailable();
  const next = page.waitForResponse((r) => r.url().includes("view=popular"), {
    timeout: 2500,
  });
  await click("popular");
  await next;
  await page.locator("#results[aria-busy=false]").waitFor();
  assert.equal(await page.evaluate(() => window.calls), 2);
  assert.equal(reads, 4);
  console.log(
    vp,
    "second token stalled, next filter completed without token retry",
  );
  mode = "reject";
  await visit("/projects/demo-game");
  await see("project-detail");
  await unavailable();
  await page.route(normal + "/api/creators/*", async (r) => {
    assert(!r.request().headers().authorization);
    await r.fulfill({
      response: await page.request.get(
        r.request().url().replace(normal, origin),
      ),
    });
  });
  await visit("/creators/" + id);
  await see("portfolio-grid");
  await unavailable();
  const beforeOwner = reads;
  await visit("/projects/demo-game/edit");
  await see("load-error");
  assert.equal(reads, beforeOwner);
  mode = "vote";
  await visit("/");
  await see("featured-grid");
  await click("vote");
  await page
    .getByText("Sesi tidak dapat diperiksa.", { exact: false })
    .waitFor();
  assert.equal(writes, 0);
  console.log(
    vp,
    "sign-in retries recovered, public project/profile, zero failed-token owner reads and writes",
  );
  if (vp === "desktop") {
    mode = "race";
    const viewer = normal + "/api/viewer?*";
    const stale = Promise.withResolvers(),
      started = Promise.withResolvers();
    await page.route(
      viewer,
      async (r) => {
        started.resolve();
        await stale.promise;
        await r.fulfill({ json: [] });
      },
      { times: 1 },
    );
    await visit("/");
    await started.promise;
    const first = page.getByTestId("vote").first();
    assert(await first.isDisabled());
    const count = reads;
    await click("featured");
    await click("popular");
    await see("popular-grid");
    await page.locator(".vote:enabled").first().waitFor();
    assert.equal(reads, count + 1);
    const expired = page.waitForResponse(viewer);
    stale.resolve();
    await (await expired).finished();
    const sent = Promise.withResolvers(),
      finish = Promise.withResolvers();
    let mutations = 0;
    await page.route(normal + "/api/projects/*/vote", async (r) => {
      mutations++;
      assert.equal(r.request().method(), "PUT");
      assert(r.request().headers().authorization);
      sent.resolve();
      await finish.promise;
      await r.fulfill({ json: { voted: 1, votes: 4, name: "Fixture" } });
    });
    await first.evaluate((b) => {
      b.click();
      b.click();
    });
    await sent.promise;
    await click("latest");
    await see("latest-grid");
    assert(await first.isDisabled());
    finish.resolve();
    await page.locator(".vote:enabled").first().waitFor();
    assert.equal(mutations, 1);
    assert.equal(await first.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator("#account-error").count(), 0);
    console.log(
      "Stale viewer failure, duplicate tab, double vote and late write passed",
    );
    for (mode of ["initial", "load"]) {
      await visit("/");
      await see("empty-results");
      await recover("account");
    }
    console.log("Initial token and Clerk load timeout recovery passed");
  }
}
