import { photos, bindPhotos } from "./photos";
import {
  categories,
  providerId,
  safeLink,
  type Card,
  type Portfolio,
  type Project,
} from "../shared";
import {
  init,
  currentAccount,
  settledAccount,
  SessionFailure,
  session,
  request,
  publicRead,
  Failure,
  login,
  mountAccount,
  logout,
  embeddedBrowser,
  cleanSignInUrl,
} from "./client";
import {
  $,
  main,
  button,
  privacyLink,
  esc,
  icon,
  labels,
  avatar,
  maker,
  card,
  loadCovers,
  vote,
  voteLabel,
  errorText,
} from "./ui";
import { submission } from "./submit";
const dialog = $<HTMLDialogElement>("dialog");
const path = location.pathname.replace(/\/$/, "");
const profile = path.startsWith("/creators/");
const collection = path === "/featured";

const loader = $(".dots-loader");
const status = $("#status");
function loadingLabel(label: string) {
  loader.lastElementChild!.textContent = label;
  if (status.textContent !== label) status.textContent = label;
}
const edit = /^\/projects\/[a-z0-9-]+\/edit$/.test(path);
const protectedPage = path === "/submit" || edit;
let account: "pending" | "guest" | "verified" | "unavailable" = "pending";
let generation = 0;
const writes = new Set<Promise<Project>>();
type Viewer = Pick<Card, "id" | "votes" | "voted"> & { canEdit: number };
const pendingReads = new Map<string, Promise<Viewer[]>>();

async function personalize(items: Card[], project?: Project) {
  if (!items.length) return;
  const turn = generation;
  const active = async () =>
    (await settledAccount()) &&
    turn === generation &&
    account !== "unavailable";
  await ready;
  if (!(await active())) {
    if (turn === generation && account === "unavailable") disableVotes();
    return;
  }
  const buttons = [...main.querySelectorAll<HTMLButtonElement>(".vote")];
  if (account === "verified") {
    // Returning to a project during a vote must read the committed result.
    if (writes.size) await Promise.allSettled(writes);
    if (!(await active())) return;
    const query = new URLSearchParams(
      items.map(({ id }) => ["id", id]),
    ).toString();
    let read = pendingReads.get(query);
    if (!read) {
      read = request<Viewer[]>("viewer?" + query);
      pendingReads.set(query, read);
    }
    try {
      const rows = await read;
      if (!(await active())) return;
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const item of items) {
        const row = byId.get(item.id);
        if (!row || ![0, 1].includes(row.voted))
          throw new Error("Sesi tidak valid.");
        item.voted = row.voted;
        item.votes = row.votes;
      }
      if (project) {
        if (byId.get(project.id)?.canEdit === 1)
          $(".back", main).insertAdjacentHTML(
            "afterend",
            '<a class="intent" data-testid="edit-project" href="/projects/' +
              project.id +
              '/edit">Edit karya</a>',
          );
        $(project.photos.length <= 1 ? ".details" : ".reading").insertAdjacentHTML(
          "beforeend",
          feature(project),
        );
      }
    } catch {
      if (await active()) sessionError();
      return;
    } finally {
      if (pendingReads.get(query) === read) pendingReads.delete(query);
    }
  }
  for (const [index, b] of buttons.entries()) {
    const item = items[index];
    b.setAttribute(
      "aria-pressed",
      String(account === "verified" && !!item.voted),
    );
    updateVote(b, item);
    b.disabled = false;
  }
}
function updateVote(b: HTMLButtonElement, item: Card) {
  const label = b.querySelector("b");
  if (label) label.textContent = item.voted ? "Upvoted" : "Upvote";
  const action = item.voted
    ? `Batalkan dukungan untuk ${item.name}, ${item.votes} suara`
    : voteLabel(item);
  b.setAttribute("aria-label", label ? `${label.textContent}. ${action}` : action);
  $("span", b).textContent = String(item.votes);
}
const switchNotice =
  '<p class="notice" role="alert" data-testid="browser-switch">Proses masuk terputus karena berpindah browser. Mulai lagi dan selesaikan di browser yang sama.</p>';
function handoffPanel(kind: "android" | "ios", switched: boolean) {
  const url = cleanSignInUrl();
  const browser = kind === "ios" ? "Safari" : "Chrome atau browser utama";
  document.title = "Masuk · Codex Community Indonesia";
  main.innerHTML = `<section class="account-panel handoff" data-testid="browser-handoff">
    <img class="welcome" width="1368" height="456" src="/dots/community-dots.webp" alt=""><a href="/" class="back">← Kembali ke galeri</a>
    ${switched ? switchNotice : ""}<h1>Buka di browser untuk masuk</h1>
    <p>Masuk dengan Google tidak bisa diselesaikan di dalam aplikasi ini. Buka halaman masuk di ${browser}, lalu tekan Masuk dengan Google di sana.</p>
    ${kind === "android" ? '<a class="primary" data-testid="open-browser" href="intent://' + esc(location.host) + '/sign-in#Intent;scheme=https;end">Buka di browser</a>' : ""}
    ${button("Salin tautan masuk", "copy-link", kind === "ios" ? "primary" : "")}
    <input readonly data-testid="sign-in-link" aria-label="Tautan halaman masuk" value="${esc(url)}">
    <p class="handoff-tip">${kind === "android" ? "Tidak terbuka? Tekan ⋮ di pojok kanan atas, lalu pilih Buka di browser. Atau salin tautan dan tempel di Chrome." : "Setelah disalin, buka Safari lalu tempel tautannya di kolom alamat."}</p>
    <output role="status" data-testid="copy-status"></output>
    ${privacyLink}</section>`;
  const input = $<HTMLInputElement>("[data-testid=sign-in-link]");
  const result = $("[data-testid=copy-status]");
  $<HTMLButtonElement>("[data-testid=copy-link]").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      result.textContent =
        "Tautan disalin. Tempel di " +
        (kind === "ios" ? "Safari" : "browser") +
        ".";
    } catch {
      input.focus();
      input.select();
      result.textContent = "Salin tautan yang dipilih di atas secara manual.";
    }
  };
}
function accountPanel(provider = false, switched = false) {
  const back = edit ? path.slice(0, -5) : "/";
  const backLabel = edit
    ? "Kembali ke karya"
    : provider
      ? "Kembali"
      : "Kembali ke galeri";
  const heading = edit ? "Edit karya" : "Kirim karya";
  const message = edit
    ? "Masuk dengan akun pemilik karya."
    : "Masuk untuk membagikan karyamu di galeri.";
  document.title =
    (path === "/sign-in" ? "Masuk" : heading) + " · Codex Community Indonesia";
  main.innerHTML = `<section class="account-panel">
    <img class="welcome" width="1368" height="456" src="/dots/community-dots.webp" alt=""><a href="${back}" class="back">← ${backLabel}</a>
    ${
      provider
        ? (switched ? switchNotice : "") +
          '<div class="provider-host"><div id="clerk-sign-in"></div></div>'
        : account === "unavailable"
          ? '<div id="account-error" role="alert"><h1>Akun belum bisa dimuat</h1><p>Coba muat ulang untuk melanjutkan.</p></div>' +
            button("Coba lagi", "login", "primary")
          : "<h1>" +
            heading +
            "</h1><p>" +
            message +
            "</p>" +
            button(
              __LOCAL__ ? "Masuk" : "Masuk dengan Google",
              "login",
              "primary",
            )
    }
    ${privacyLink}</section>`;
  if (!provider)
    $("[data-testid=login]").onclick =
      account === "unavailable" ? () => location.reload() : auth;
}
function sessionError() {
  if (account === "unavailable") return;
  account = "unavailable";
  if (protectedPage || path === "/sign-in") {
    const restore = main.contains(document.activeElement);
    const back = main.querySelector<HTMLAnchorElement>(".back");
    accountPanel();
    if (back) $(".back", main).replaceWith(back);
    if (restore) $("[data-testid=login]").focus();
    return;
  }
  publicRecovery();
}
function disableVotes() {
  for (const vote of main.querySelectorAll<HTMLButtonElement>(".vote")) {
    vote.disabled = true;
    vote.setAttribute("aria-label", "Akun belum bisa dimuat");
  }
}
function publicRecovery() {
  const control = $<HTMLButtonElement>("[data-testid=account]");
  control.disabled = false;
  disableVotes();
  main.querySelector(".curation")?.remove();
  main.querySelector("[data-testid=edit-project]")?.remove();
  control.textContent = "Muat akun";
  control.setAttribute("aria-label", "Coba muat akun lagi");
  control.setAttribute("aria-describedby", "account-error");
  control.onclick = () => location.reload();
  control.parentElement!.insertAdjacentHTML(
    "beforebegin",
    '<span id="account-error" role="alert" class="sr">Akun belum bisa dimuat.</span>',
  );
}
function header() {
  $("header .wrap").insertAdjacentHTML(
    "beforeend",
    `<div class="actions">${button("", "account", "plain")}<a href="/submit" class="primary"><b>+</b> Kirim karya</a></div>`,
  );
  updateAccount();
}
function updateAccount() {
  const control = $<HTMLButtonElement>("[data-testid=account]");
  control.disabled = account === "pending";
  control.textContent = control.disabled
    ? "…"
    : (session.maker?.split(" ")[0] ?? "Masuk");
  control.onclick = auth;
  if (control.disabled) control.setAttribute("aria-label", "Memuat akun");
  else if (!__LOCAL__ && !session.maker)
    control.setAttribute("aria-label", "Masuk dengan Google");
  else control.removeAttribute("aria-label");
}
function auth() {
  if (account === "unavailable") {
    $("[data-testid=account], [data-testid=login]").focus();
    return;
  }
  if (!__LOCAL__ && !session.maker && session.publishableKey) {
    void login().catch(sessionError);
    return;
  }
  dialog.innerHTML = `<div class="row"><h2 id="prompt">${session.maker ? esc(session.maker) : "Masuk ke komunitas"}</h2>${button("×", "close", "close", 'aria-label="Tutup"')}</div>
${session.maker ? (session.creatorId ? '<a class="primary" href="/creators/' + esc(session.creatorSlug ?? session.creatorId) + '">Profil saya</a>' : '<a class="primary" href="/submit">Kirim karya</a>') + button("Keluar", "logout") : __LOCAL__ ? `<p>Demo lokal · Pilih akun untuk mencoba galeri dengan data contoh.</p>${button("Ayu Wibowo · Kreator", "maker", "primary")}${button("Bayu Putra · Anggota", "member")}${button("Indah Dewi · Pengelola", "organizer")}` : "<p>Pilih Google untuk mengirim karya atau memberi dukungan.</p>" + button("Lanjutkan dengan Google", "signin", "primary") + privacyLink}
<p role="alert"></p>`;
  dialog.dataset.testid = "sign-in-prompt";
  dialog.showModal();
  dialog.onclick = async (e) => {
    const b = (e.target as Element).closest("button");
    if (!b) return;
    const id = b.dataset.testid;
    if (id === "close") return dialog.close();
    b.disabled = true;
    try {
      if (id === "logout") await logout();
      else await login(id);
      dialog.close();
    } catch (err) {
      $("[role=alert]", dialog).textContent = errorText(err);
    } finally {
      b.disabled = false;
    }
  };
}
const collectionLink =
  '<a class="collection-link" href="/featured">Lihat koleksi <span aria-hidden="true">→</span></a>';
function share(id: string, canonical?: string) {
  const trigger = button(
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 12v8h16v-8"/></svg>' +
      (canonical ? "<span>Bagikan</span>" : " Bagikan" + (profile ? " profil" : collection ? " koleksi" : "")),
    id,
    "share",
    canonical ? 'aria-label="Bagikan" title="Bagikan" aria-expanded="false" aria-controls="share-panel"' : "",
  );
  const output = '<output role="status"></output>';
  if (!canonical) return `<div class="sharing">${trigger}${output}</div>`;
  const copy = button(
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg> Salin tautan',
    "copy-project", "copy",
  );
  return `<div class="sharing">${trigger}
    <div id="share-panel" role="group" aria-label="Bagikan karya" hidden>
      <div class="copy-row">${copy}${output}</div>
      <a class="intent" href="https://twitter.com/intent/tweet?url=${encodeURIComponent(canonical)}" target="_blank" rel="noopener noreferrer">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 3h5.6l4.7 6.4L19 3h2l-6.8 7.6L21.8 21h-5.6l-5.1-7-6.2 7h-2l7.3-8.2L3 3Zm3 1.5 11 15h1.8l-11-15Z" fill-rule="evenodd"/></svg>Bagikan ke X
      </a>
    </div>
  </div>`;
}
function bindShare(url: string) {
  let reset: number | undefined,
    attempt = 0;
  const trigger = $(".share");
  const panel = document.getElementById("share-panel");
  const copy = panel ? $(".copy", panel) : trigger;
  if (panel) {
    const group = $(".sharing");
    const toggle = (open: boolean, keyboard = false) => {
      panel.hidden = !open;
      trigger.setAttribute("aria-expanded", String(open));
      if (open && keyboard) copy.focus({ preventScroll: true });
      if (!open) {
        attempt++;
        clearTimeout(reset);
        const output = $("output", group);
        output.replaceChildren();
        delete output.dataset.testid;
      }
    };
    trigger.onclick = (event) => toggle(!!panel.hidden, event.detail === 0);
    group.onkeydown = (e) => {
      if (e.key === "Escape" && !panel.hidden) {
        toggle(false);
        trigger.focus();
      }
    };
    const dismiss = (e: Event) => {
      if (!panel.hidden && !group.contains(e.target as Node)) toggle(false);
    };
    document.addEventListener("click", dismiss);
    document.addEventListener("focusin", dismiss);
  }
  copy.onclick = async () => {
    const out = $(".sharing output");
    const turn = ++attempt;
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(url);
      if (turn !== attempt) return;
      out.textContent = "Tautan disalin";
      reset = window.setTimeout(() => {
        out.textContent = "";
        delete out.dataset.testid;
      }, 1700);
    } catch {
      if (turn !== attempt) return;
      out.innerHTML =
        '<label>Salin tautan <input readonly value="' + esc(url) + '"></label>';
      $<HTMLInputElement>("input", out).select();
    }
    out.dataset.testid = "share-result";
  };
}
function gallery() {
  const link = (v: string, c?: string, n = 1) => {
    const params = new URLSearchParams();
    if (v !== "featured") params.set("view", v);
    if (c) params.set("category", c);
    if (n > 1) params.set("page", String(n));
    return (collection ? "/featured" : "/") + (params.size ? "?" + params : "");
  };
  const nav = (key: string, label: string, href: string) =>
    `<a href="${href}" data-testid="${key}">${label}</a>`;
  if (collection)
    document.title = "Pilihan pengelola · Codex Community Indonesia";
  main.innerHTML = collection
    ? `<a href="/" class="back">← Galeri</a>`
    : `<section class="hero row"><div><div class="kicker"><i></i> Galeri komunitas ${__LOCAL__ ? " / Demo lokal" : ""}</div>
<h1>Dibuat dengan <em>Codex.</em></h1>
<p>Lihat cara kreator Indonesia memakai Codex untuk menulis kode dan menguji ide.</p>${collectionLink}</div><div class="friends" aria-hidden="true"><img fetchpriority="low" src="/dots/community-dots.webp" width="1368" height="456" alt=""></div></section>`;
  main.insertAdjacentHTML(
    "beforeend",
    `<div class="toolbar row">${
      collection
        ? `<div class="collection-head row"><h1>Pilihan <em>pengelola.</em></h1>${share("share-collection")}</div>`
        : `<nav aria-label="Urutan">${Object.entries({
            featured: "Pilihan",
            popular: "Populer",
            latest: "Terbaru",
          })
            .map(([key, label]) => nav(key, label, link(key)))
            .join("")}</nav>`
    }
<div class="filter"><label for="category">Kategori</label><select id="category" aria-label="Kategori"><option value="">Semua kategori</option>${categories.map((c) => '<option value="' + c + '">' + labels[c] + "</option>").join("")}</select></div></div>
<div id="results" tabindex="-1"></div>`,
  );
  if (collection) bindShare(location.origin + "/featured");
  const filter = $<HTMLSelectElement>("#category"),
    results = $("#results");
  results.before(loader);
  let delay: number | undefined;
  let keyboard = false;
  main.addEventListener("keydown", () => (keyboard = true));
  main.addEventListener("pointerdown", () => (keyboard = false));
  function navigate(href: string) {
    if (href === location.pathname + location.search) return;
    history.pushState(null, "", href);
    void update();
  }
  main.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>(
      "nav a,.pager a,.empty a",
    );
    if (
      !a ||
      a.pathname !== location.pathname ||
      e.button ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey
    )
      return;
    e.preventDefault();
    keyboard = !e.detail;
    navigate(a.pathname + a.search);
  });
  window.addEventListener("popstate", () => {
    keyboard = true;
    void update();
  });
  async function update() {
    const turn = ++generation;
    for (const b of results.querySelectorAll<HTMLButtonElement>(".vote"))
      b.disabled = true;
    const query = new URLSearchParams(location.search);
    const view = collection
      ? "featured"
      : ["popular", "latest"].includes(query.get("view")!)
        ? query.get("view")!
        : "featured";
    const category = categories.find((c) => c === query.get("category"));
    const page = Math.max(1, Number.parseInt(query.get("page") || "1") || 1);

    filter.value = category ?? "";
    filter.onchange = () => navigate(link(view, filter.value));
    main.classList.toggle("pointer-motion", !keyboard && turn > 1);
    results.classList.remove("incoming");
    for (const a of main.querySelectorAll<HTMLAnchorElement>("nav a")) {
      const key = a.dataset.testid!;
      a.href = link(key, category);
      if (key !== view) a.removeAttribute("aria-current");
      else if (!a.hasAttribute("aria-current"))
        a.setAttribute("aria-current", "page");
    }
    results.setAttribute("aria-busy", "true");
    clearTimeout(delay);
    // Keep an already visible wave running across overlapping requests.
    if (!loader.isConnected) {
      status.textContent = "";
      delay = window.setTimeout(() => {
        loader.classList.add("refreshing");
        results.before(loader);
        loadingLabel("Memuat karya…");
      }, 150);
    }
    try {
      const { items, more } = await publicRead<{
        items: Card[];
        more: boolean;
      }>(
        "projects?" +
          new URLSearchParams({
            view,
            category: category ?? "",
            page: String(page),
          }),
      );
      if (turn !== generation) return;
      const restore = results.contains(document.activeElement);
      results.classList.toggle("incoming", !keyboard && turn > 1);
      results.innerHTML = items.length
        ? `<div class="grid" data-testid="${view}-grid">${items.map((p, i) => card(p, i, collection ? (page === 1 && i === 0 ? "lead" : "pick") : "gallery")).join("")}</div>
<div class="pager">${page > 1 ? '<a href="' + link(view, category, page - 1) + '">← Sebelumnya</a>' : ""}${more ? '<a href="' + link(view, category, page + 1) + '">Berikutnya →</a>' : ""}</div>`
        : `<section class="empty" data-testid="empty-results"><h2>${category ? "Belum ada karya di kategori ini." : view === "featured" ? "Belum ada karya pilihan." : "Belum ada karya."}</h2><a href="${category || page > 1 ? link(view) : view === "featured" ? "/?view=latest" : "/submit"}">${category ? "Lihat semua kategori" : page > 1 ? "Halaman pertama" : view === "featured" ? "Lihat karya terbaru" : "Kirim karya"}</a>${!category && page === 1 && view === "featured" ? '<a class="primary" href="/submit">Kirim karya</a>' : ""}</section>`;

      loadCovers();
      void personalize(items);
      status.textContent = items.length + " karya, halaman " + page;
      if (restore) results.focus({ preventScroll: true });
    } catch (err) {
      if (turn !== generation) return;
      const restore = results.contains(document.activeElement);
      results.innerHTML = `<section class="empty" data-testid="load-error"><h2 role="alert">${esc(errorText(err))}</h2>${button("Coba lagi", "retry", "primary")}</section>`;
      status.textContent = "";
      if (restore) $("[data-testid=retry]").focus({ preventScroll: true });
      $("[data-testid=retry]").onclick = () => void update();
    } finally {
      if (turn === generation) {
        clearTimeout(delay);
        loader.remove();
        results.setAttribute("aria-busy", "false");
      }
    }
  }
  void update();
}
function feature(p: Project) {
  const chosen = p.featured !== null;
  return session.organizer
    ? '<div class="curation"><h3>Pengelola</h3>' +
        button(
          chosen ? "Hapus dari pilihan" : "Jadikan karya pilihan",
          chosen ? "unfeature" : "feature",
          "feature",
          'data-id="' + p.id + '" aria-pressed="' + chosen + '"',
        ) +
        (chosen ? collectionLink : "") +
        "</div>"
    : "";
}
async function portfolio() {
  if (!/^\/creators\/[a-z0-9-]{1,64}$/.test(path))
    throw new Failure(404, "Profil tidak ditemukan.");
  const query = new URLSearchParams();
  for (const page of new URLSearchParams(location.search).getAll("page"))
    query.append("page", page);
  const { creator, items, more } = await publicRead<Portfolio>(
    path.slice(1) + (query.size ? "?" + query : ""),
  );
  const page = Number(query.get("page") ?? 1);
  const profilePath = "/creators/" + (creator.creatorSlug ?? creator.creatorId);
  const link = (n: number) => profilePath + (n > 1 ? "?page=" + n : "");
  document.title = creator.maker + " · Codex Community Indonesia";
  main.innerHTML =
    '<a class="back" href="/">← Galeri</a>' +
    '<section class="portfolio">' +
    avatar(creator.maker) +
    "<div><h1>" +
    esc(creator.maker) +
    "</h1>" +
    "<p>" +
    (page === 1 && !more
      ? items.length + " karya"
      : "Karya terbaru" + (page > 1 ? " · Halaman " + page : "")) +
    "</p></div>" +
    share("share-profile") +
    "</section>" +
    (items.length
      ? '<div class="grid" data-testid="portfolio-grid">' +
        items.map((item, i) => card(item, i)).join("") +
        "</div>" +
        '<div class="pager">' +
        (page > 1 ? '<a href="' + link(page - 1) + '">← Sebelumnya</a>' : "") +
        (more && page < 10000
          ? '<a href="' + link(page + 1) + '">Berikutnya →</a>'
          : "") +
        "</div>"
      : '<section class="empty" data-testid="empty-results"><h2>Halaman ini tidak berisi karya.</h2><a href="' +
        profilePath +
        '">Halaman pertama</a></section>');
  loadCovers();
  void personalize(items);
  bindShare(location.origin + profilePath);
}
async function detail() {
  const p = await publicRead<Project>(path.slice(1));
  const canonical = location.origin + "/projects/" + (p.slug ?? p.id);
  const players = [
    {
      key: "youtube" as const,
      name: "YouTube",
      id: p.youtube,
      source: p.youtubeUrl,
      link: "https://youtu.be/" + p.youtube,
      src: "https://www.youtube-nocookie.com/embed/" + p.youtube,
    },
    {
      key: "tweet" as const,
      name: "X",
      id: p.tweet,
      source: p.tweetUrl,
      link: "https://x.com/i/web/status/" + p.tweet,
      src:
        "https://platform.twitter.com/embed/Tweet.html?id=" +
        p.tweet +
        "&dnt=true",
    },
  ].filter((x) => x.id);
  // Keep a creator's exact link (including timestamps) when it is also the provider fallback.
  const destination = players.find(
    (x) => p.url && providerId(p.url, x.key) === x.id,
  );
  const distinct = safeLink(p.url) && !destination;
  const sources = players
    .map(
      (x) => {
        const link = x.source && providerId(x.source, x.key) === x.id
          ? x.source
          : x === destination ? p.url : x.link;
        return `<section class="player" id="${x.key}">
    <h3>${x.key === "tweet" ? "Pos X kreator" : "Video YouTube kreator"}</h3>
    <div class="actions">${button(x.key === "tweet" ? "Tampilkan pos" : "Putar video", "load-" + x.key)}
    <a target="_blank" rel="noopener noreferrer" href="${esc(link)}">Buka di ${x.name} ↗</a></div>
  </section>`;
      },
    )
    .join("");
  const single = p.photos.length <= 1;
  const field = (title: string, value: string) =>
    value ? `<h3>${title}</h3><p>${esc(value)}</p>` : "";
  const overview = `<div class="actions support">
${vote(p, true)}
${distinct ? `<a class="website" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Buka karya<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12 12 4M4.5 4H12v7.5"/></svg></a>` : ""}
${share("share-project", canonical)}
</div>
${!distinct && sources ? `<div class="destinations">${sources}</div>` : ""}
${field("Tentang karya", p.built)}`;
  const role = field("Peran Codex", p.codex);
  const tools = field("Alat", p.tools);
  const challenge = field("Tantangan", p.challenge);
  const links = distinct ? sources : "";
  const reading = single
    ? `<div class="overview">${overview}</div>
       <div class="narrative">${role}${challenge}</div>
       <div class="details">${tools}${links}</div>`
    : overview + role + tools + challenge + links;
  document.title = p.name + " · Codex Community Indonesia";
  main.innerHTML = `<div class="row"><a class="back" href="/">← Galeri</a></div>
<section class="detail${single ? " single" : ""}" data-testid="project-detail">
<div class="identity"><div class="kicker">${labels[p.category]}${__LOCAL__ && !p.url ? " / Karya contoh" : ""}</div>
<h1>${esc(p.name)}</h1>${maker(p.maker, p.creatorSlug ?? p.creatorId)}</div>
${photos(p)}
<div class="reading">${reading}</div></section>`;
  void personalize([p], p);
  bindShare(canonical);
  bindPhotos(p);
  for (const x of players) {
    const trigger = $("[data-testid=load-" + x.key + "]");
    trigger.onclick = () => {
      const frame = document.createElement("iframe");
      frame.title = x.name + " · " + p.name;
      frame.allowFullscreen = true;
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.src = x.src;
      $("#" + x.key + " .actions").before(frame);
      trigger.closest("ui-button")!.remove();
      frame.focus({ preventScroll: true });
    };
  }
}
function failed(e: unknown) {
  const missing = e instanceof Failure && e.status === 404;
  main.innerHTML = `<section class="empty" data-testid="${missing ? "not-found" : "load-error"}">${icon("purple")}<h2 role="alert">${esc(errorText(e))}</h2>${missing ? '<a href="/">Kembali ke galeri</a>' : button("Coba lagi", "retry", "primary")}</section>`;
  if (!missing) $("[data-testid=retry]").onclick = () => location.reload();
}
main.addEventListener("click", async (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>("button[data-id]");
  if (!b || b.disabled || !currentAccount()) return;
  if (account === "guest") return auth();
  if (account !== "verified") return;
  const turn = generation;
  const active = async () =>
    (await settledAccount()) && turn === generation && account === "verified";
  const isVote = b.classList.contains("vote"),
    was = b.getAttribute("aria-pressed") === "true";
  if (b.getAttribute("aria-busy") === "true") return;
  b.setAttribute("aria-busy", "true");
  const box = isVote ? b.parentElement! : b.closest<HTMLElement>(".curation")!;
  box.querySelector("[role=alert]")?.remove();
  pendingReads.clear();
  const write = request<Project>(
    "projects/" + b.dataset.id + "/" + (isVote ? "vote" : "feature"),
    was ? "DELETE" : "PUT",
  );
  writes.add(write);
  try {
    const data = await write;
    if (!(await active())) return;
    if (!isVote) {
      const parent = box.parentElement!;
      const restore = document.activeElement === b;
      box.outerHTML = feature(data);
      if (restore) $(".feature", parent).focus({ preventScroll: true });
      return;
    }
    b.setAttribute("aria-pressed", String(!!data.voted));
    updateVote(b, data);
    b.querySelector("span + svg")?.remove();
    if (
      data.voted &&
      e.detail > 0 &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      b.insertAdjacentHTML("beforeend", icon("blue"));
      const smile = b.lastElementChild!;
      const remove = () => smile.remove();
      smile.addEventListener("animationend", remove, { once: true });
      smile.addEventListener("animationcancel", remove, { once: true });
    }
  } catch (err) {
    if (!(await active())) return;
    const msg = document.createElement("span");
    msg.role = "alert";
    msg.textContent = errorText(err);
    box.append(msg);
    if (
      err instanceof SessionFailure ||
      (err instanceof Failure && err.status === 401)
    )
      sessionError();
  } finally {
    writes.delete(write);
    b.removeAttribute("aria-busy");
  }
});
if (!path || path === "/meetup")
  $(`header nav a[href="${path || "/"}"]`).setAttribute("aria-current", "page");
else if (collection || profile || path.startsWith("/projects/"))
  $('header nav a[href="/"]').setAttribute("aria-current", "location");
if (profile) loadingLabel("Memuat profil…");
else if (path === "/submit") loadingLabel("Memuat formulir…");
const guarded = protectedPage || path === "/sign-in";
if (!guarded) header();
const accountUnavailable = () => account === "unavailable";
const ready = init().then(
  () => {
    account = session.maker ? "verified" : "guest";
    if (!guarded) updateAccount();
  },
  () => {
    if (guarded) account = "unavailable";
    else sessionError();
  },
);
try {
  if (guarded) await ready;
  const accountFailed = accountUnavailable();
  const signIn = path === "/sign-in" && (session.proxyUrl || accountFailed);
  const needsLogin = protectedPage && (!session.maker || accountFailed);
  if (guarded && !signIn && !needsLogin) header();
  if (needsLogin || (signIn && accountFailed)) accountPanel();
  else if (!path || collection) gallery();
  else if (path === "/meetup") {
    $(".meetup-actions").insertAdjacentHTML("beforeend", share("share-meetup"));
    bindShare(location.origin + "/meetup");
  } else if (signIn) {
    const switched =
      new URLSearchParams(location.search).get("error") === "browser_switch";
    if (switched) history.replaceState(null, "", "/sign-in" + location.hash);
    const embedded = !session.maker && embeddedBrowser();
    if (embedded) handoffPanel(embedded, switched);
    else {
      accountPanel(true, switched);
      try {
        await mountAccount(
          $<HTMLDivElement>("#clerk-sign-in"),
          $<HTMLAnchorElement>(".back"),
        );
      } catch {
        sessionError();
      }
    }
  } else if (profile) await portfolio();
  else if (path === "/submit") submission($(".dots-wave",loader));
  else if (/^\/projects\/[a-z0-9-]+$/.test(path)) await detail();
  else if (edit) {
    const projectPath = path.slice(0, -5);
    const project = await request<Project>(projectPath.slice(1));
    if (project.canEdit) submission($(".dots-wave",loader),project);
    else
      main.innerHTML =
        '<section class="empty"><h2 role="alert">Hanya pemilik yang bisa mengedit karya ini.</h2><a href="' +
        projectPath +
        '">Kembali ke karya</a></section>';
  } else throw new Failure(404, "Halaman tidak ditemukan.");
} catch (e) {
  failed(e);
} finally {
  main.setAttribute("aria-busy", "false");
  if (loader && !loader.isConnected) status.textContent = "";
}
