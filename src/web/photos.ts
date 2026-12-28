import type { Project } from "../shared";
import { $, button, esc } from "./ui";

const arrow = (next: boolean) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${next ? "m9 5 7 7-7 7" : "m15 5-7 7 7 7"}"/></svg>`;

export function photos(p: Project) {
  const multiple = p.photos.length > 1;
  return `<div class="media">
  <a href="${esc(p.cover)}" class="stage full-image${multiple ? " multiple" : ""}" target="_blank" rel="noopener noreferrer">
    <img class="art" fetchpriority="high" src="${esc(p.cover)}" alt="Sampul ${esc(p.name)}">
    <span class="sr">Lihat gambar penuh</span>
  </a>
  ${
    multiple
      ? `<div class="steps" role="group" aria-label="Foto karya">
    ${button(arrow(false), "prev-photo", "", 'aria-label="Foto sebelumnya"')}
    <div class="strip">${p.photos.map((src, i) => button(`<img alt="" src="${esc(src)}" loading="lazy">`, "thumbnail-" + i, "thumbnail", `aria-label="Lihat foto ${i + 1}" aria-pressed="${i === 0}"`)).join("")}</div>
    ${button(arrow(true), "next-photo", "", 'aria-label="Foto berikutnya"')}
    <span role="status">Foto 1 dari ${p.photos.length}</span>
  </div>`
      : ""
  }
  <div class="photo-failure" hidden><span role="alert"></span>${button("Coba lagi", "retry-photo")}</div></div>`;
}

export function bindPhotos(p: Project) {
  const stage = $<HTMLAnchorElement>(".stage");
  const thumbs = Array.from(
    document.querySelectorAll<HTMLButtonElement>(".strip .thumbnail"),
  );
  const failure = $(".photo-failure");
  const retry = $("[data-testid=retry-photo]");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let current = $<HTMLImageElement>(".art"),
    selected = 0,
    requested = 0,
    version = 0;
  let previous: HTMLImageElement | undefined;

  function finish() {
    previous?.remove();
    previous = undefined;
    current.getAnimations().forEach((a) => a.cancel());
  }
  reduced.addEventListener("change", finish);
  // Move only the thumbnail strip. Keyboard focus must be visible even
  // while the requested image is still decoding.
  function reveal(thumb: HTMLButtonElement) {
    const strip = $(".strip");
    strip.scrollLeft =
      thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
  }
  function focusPhoto(index: number) {
    const thumb = thumbs[index];
    reveal(thumb);
    thumb.focus({ preventScroll: true });
  }
  function failed(index: number) {
    requested = selected;
    if (document.activeElement === thumbs[index]) focusPhoto(selected);
    failure.hidden = false;
    $("[role=alert]", failure).textContent = "Foto belum bisa dimuat.";
    retry.onclick = (e) => void show(index, e.detail > 0);
  }
  current.onerror = () => {
    if (!version) failed(0);
  };
  if (current.complete && !current.naturalWidth) failed(0);

  async function show(index: number, animate: boolean) {
    const turn = ++version;
    requested = index;
    finish();
    const next = new Image();
    next.src = p.photos[index] ?? p.cover;
    stage.setAttribute("aria-busy", "true");
    try {
      await next.decode();
    } catch {
      if (turn === version) failed(index);
      return;
    } finally {
      if (turn === version) stage.removeAttribute("aria-busy");
    }
    if (turn !== version) return;
    if (document.activeElement === retry)
      (thumbs[index] ?? stage).focus({ preventScroll: true });
    failure.hidden = true;
    selected = index;
    next.alt = !p.photos.length
      ? "Sampul sementara"
      : "Foto " + (index + 1) + " · " + p.name;
    next.className = "art";
    stage.href = next.src;
    previous = current;
    previous.className = "outgoing";
    previous.alt = "";
    current = next;
    stage.prepend(next);
    if (animate && !reduced.matches && previous.naturalWidth) {
      const timing = { duration: 180, easing: "ease-out" };
      const fading = previous;
      fading.animate({ opacity: [1, 0] }, timing).onfinish = () => {
        if (previous === fading) finish();
      };
      next.animate({ opacity: [0, 1] }, timing);
    } else finish();
    if (!thumbs.length) return;
    thumbs.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === index)),
    );
    $(".steps span").textContent =
      "Foto " + (index + 1) + " dari " + thumbs.length;
    const focused = thumbs.find((thumb) => thumb === document.activeElement);
    reveal(focused ?? thumbs[index]);
  }
  if (!thumbs.length) return;
  function move(step: number, animate: boolean) {
    void show((requested + step + thumbs.length) % thumbs.length, animate);
  }
  $("[data-testid=prev-photo]").onclick = (e) => move(-1, e.detail > 0);
  $("[data-testid=next-photo]").onclick = (e) => move(1, e.detail > 0);
  thumbs.forEach((b, i) => (b.onclick = (e) => void show(i, e.detail > 0)));
  $(".steps").onkeydown = (e) => {
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      !["ArrowLeft", "ArrowRight"].includes(e.key)
    )
      return;
    e.preventDefault();
    move(e.key === "ArrowRight" ? 1 : -1, false);
    focusPhoto(requested);
  };
}
