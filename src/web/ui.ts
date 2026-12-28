import type { Card, Category } from "../shared";
export const main = document.querySelector("main")!;
export const $ = <T extends HTMLElement = HTMLElement>(
  s: string,
  root: ParentNode = document,
) => root.querySelector<T>(s)!;
export const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const labels: Record<Category, string> = {
  games: "Game",
  video: "Video",
  sites: "Website",
  apps: "Aplikasi",
  other: "Lainnya",
};
export const icon = (color: string) =>
  '<svg aria-hidden="true" viewBox="0 0 200 220"><use href="#dot-' +
  color +
  '"/></svg>';
export function button(label: string, id: string, cls = "", extra = "") {
  return (
    '<ui-button><button type="button" data-slot="button" class="' +
    cls +
    '" data-testid="' +
    id +
    '" ' +
    extra +
    ">" +
    label +
    "</button></ui-button>"
  );
}
export function avatar(name: string) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    '<span class="avatar" aria-hidden="true" style="background:' +
    ["#b9d6ff", "#f8c9ae", "#e0cafa", "#f7d990", "#bce7cf"][
      name.charCodeAt(0) % 5
    ] +
    '">' +
    esc(initials) +
    "</span>"
  );
}
export function maker(name: string, creatorId?: string | null) {
  const label = avatar(name) + "<span>" + esc(name) + "</span>";
  return creatorId
    ? '<a class="maker" href="/creators/' +
        esc(creatorId) +
        '" aria-label="Lihat profil ' +
        esc(name) +
        '">' +
        label +
        "</a>"
    : '<span class="maker">' + label + "</span>";
}
export const voteLabel = (p: Card) => `Dukung ${p.name}, ${p.votes} suara`;
export function vote(p: Card, detail = false) {
  const arrow = detail
    ? '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M8.6 3.8a1.65 1.65 0 0 1 2.8 0l6.3 10.3a1.6 1.6 0 0 1-1.4 2.4H3.7a1.6 1.6 0 0 1-1.4-2.4Z"/></svg><b lang="en">Upvote</b>'
    : '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 10 5-5 5 5" stroke="currentColor" stroke-width="2" fill="none"/></svg>';
  return button(
    arrow + "<span>" + p.votes + "</span>",
    "vote",
    "vote",
    'data-id="' +
      p.id +
      '" disabled aria-label="' +
      (detail ? "Upvote. " : "") +
      "Memeriksa akun. " +
      esc(voteLabel(p)) +
      '"',
  );
}
export function card(
  p: Card,
  index: number,
  mode: "lead" | "pick" | "gallery" | "preview" = "gallery",
) {
  const defer =
    mode !== "preview" && index > 0 && matchMedia("(max-width: 700px)").matches;
  const excerpt =
    mode !== "gallery" && p.codexExcerpt
      ? `<p class="excerpt">${esc(p.codexExcerpt)}</p>`
      : "";
  return `<article class="${mode}" data-testid="card-${p.id}"><a class="cover" href="/projects/${p.slug ?? p.id}" tabindex="-1" aria-hidden="true"><img width="1152" height="768" ${index === 0 && mode !== "preview" ? 'fetchpriority="high"' : index >= 3 ? 'loading="lazy"' : ""} ${defer ? "data-src" : "src"}="${esc(p.cover)}" alt=""></a>
<div class="story"><div class="row meta"><div><h2><a href="/projects/${p.slug ?? p.id}">${esc(p.name)}</a></h2>
<div class="credit">${maker(p.maker, p.creatorSlug ?? p.creatorId)}<span>${labels[p.category]}</span></div></div>${mode === "preview" || mode === "lead" ? "" : vote(p)}</div>${excerpt}${mode === "lead" ? vote(p) : ""}</div></article>`;
}
// On single-column screens Chromium's lazy-load margin can include the
// entire gallery. Give the first cover a head start until it settles or
// another card comes into view, then return control to native lazy loading.
export function loadCovers() {
  const deferred = main.querySelectorAll<HTMLImageElement>(
    ".cover img[data-src]",
  );
  if (!deferred.length) return;
  const first = $<HTMLImageElement>(".cover img", main);
  // The next row may peek into the first viewport by a few pixels.
  const threshold = 0.15;
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.intersectionRatio >= threshold))
        release();
    },
    { threshold },
  );
  function release() {
    observer.disconnect();
    first.removeEventListener("load", release);
    first.removeEventListener("error", release);
    for (const img of deferred) {
      if (!img.isConnected || !img.dataset.src) continue;
      img.src = img.dataset.src;
      delete img.dataset.src;
    }
  }
  if (first.complete) return release();
  first.addEventListener("load", release);
  first.addEventListener("error", release);
  for (const img of deferred) observer.observe(img);
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : "Terjadi kesalahan. Coba lagi.";
}

export const privacyLink =
  '<a class="privacy-link" href="/privasi">Kebijakan Privasi</a>';
