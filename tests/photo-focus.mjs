import assert from "node:assert/strict";

// Six photos overflow the strip on a phone. Hold one decode so the test can
// distinguish keyboard focus from the last photo that actually loaded.
export async function checkPhotoFocus(page, origin, observe) {
  const images = ["langit", "ruang", "saku", "pulang", "bakmi", "gema"].map(
    (name) => "/art/" + name + ".webp",
  );
  await page.route(
    "**/api/projects/langit-nusantara",
    async (route) => {
      const project = await (await route.fetch()).json();
      await route.fulfill({
        json: { ...project, cover: images[0], photos: images },
      });
    },
    { times: 1 },
  );
  await page.goto(origin + "/projects/demo-game");
  const first = page.getByTestId("thumbnail-0");
  const retry = page.getByTestId("retry-photo");
  const selected = (i) =>
    page.locator(`[data-testid="thumbnail-${i}"][aria-pressed=true]`).waitFor();
  const state = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      const r = active.getBoundingClientRect();
      const strip = document.querySelector(".strip").getBoundingClientRect();
      return {
        target: active.dataset.testid,
        visible: r.left >= strip.left && r.right <= strip.right,
        top: scrollY,
      };
    });
  await first.scrollIntoViewIfNeeded();
  await first.press("ArrowLeft");
  await selected(5);
  const top = (await state()).top;
  const check = async (name, n) => {
    const actual = await state();
    if (observe) await observe(name, actual);
    else
      assert.deepEqual(actual, {
        target: "thumbnail-" + n,
        visible: true,
        top,
      });
  };
  const hold = () =>
    page.evaluate(() => {
      const original = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function () {
        HTMLImageElement.prototype.decode = original;
        return new Promise((_, reject) => {
          window.failNextPhoto = () => reject(Error("unavailable"));
        });
      };
    });
  await hold();
  await page.keyboard.press("ArrowRight");
  await check("photo-pending", 0);
  await page.evaluate(() => window.failNextPhoto());
  await retry.waitFor();
  await selected(5);
  await check("photo-failed", 5);
  await retry.press("Enter");
  await selected(0);
  await check("photo-retry", 0);
  await hold();
  await page.keyboard.press("ArrowLeft");
  await page.getByTestId("next-photo").focus();
  await page.evaluate(() => window.failNextPhoto());
  await retry.waitFor();
  assert.equal((await state()).target, "next-photo");
}
