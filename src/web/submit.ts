import { artwork, candidates, resolveSource } from "./automatic";
import {
  categories,
  autoCoverPrefix,
  fallbackCover,
  maxCover,
  maxPhotos,
  safeLink,
  providerId,
  type Category,
  type Project,
} from "../shared";
import { Failure, session, request } from "./client";
import { $, main, button, card, labels, errorText, esc } from "./ui";
export function submission(wave: Element, project?: Project) {
  const maker = session.maker;
  if (!maker) throw new Failure(401, "Masuk untuk melanjutkan.");
  const detail = "/projects/" + (project?.slug ?? project?.id);
  main.innerHTML = project
    ? '<a class="back" href="' +
      detail +
      '">← Kembali ke karya</a><h1 tabindex="-1">Edit <em>karya.</em></h1><p>Perubahan langsung terlihat di galeri setelah disimpan.</p>'
    : '<a class="back" href="/">← Galeri</a><h1>Kirim <em>karya.</em></h1>';
  const field = (
    key: string,
    title: string,
    placeholder: string,
    max = 3000,
    requirement: "required" | "optional" | "group" = "required",
  ) => {
    const attrs = `name="${key}" placeholder="${placeholder}" maxlength="${max}" ${requirement === "required" ? "required" : ""}`;
    return `<label>${title} ${requirement === "group" ? "" : requirement === "optional" ? "<span>(opsional)</span>" : "<span>(wajib)</span>"}${max === 3000 ? '<ui-textarea><textarea rows="3" data-slot="textarea" ' + attrs + "></textarea></ui-textarea>" : '<ui-input><input data-slot="input" ' + attrs + "></ui-input>"}</label>`;
  };
  main.insertAdjacentHTML(
    "beforeend",
    `<form novalidate><div class="submission"><fieldset>
<div class="pair">${field("name", "Nama karya", "Judul karyamu", 100)}
<label>Kategori <span>(wajib)</span><select name="category" required><option value="" disabled selected>Pilih kategori</option>${categories.map((c) => '<option value="' + c + '">' + labels[c] + "</option>").join("")}</select></label></div>
<fieldset class="links"><legend>Tautan <span>(wajib)</span><span class="link-hint">Isi setidaknya satu tautan HTTPS di bawah ini.</span></legend>
${field("url", "Tautan karya", "https://", 2048, "group")}
${field("youtube", "Video YouTube", "https://youtu.be/…", 2048, "group")}
${field("tweet", "Pos X (Twitter)", "https://x.com/…/status/…", 2048, "group")}
</fieldset>
<section class="drop" aria-labelledby="photo-title">
<div class="row"><strong id="photo-title">Foto karya <span>(opsional)</span> <span id="photo-count"></span></strong>
<label class="picker" data-slot="button"><span id="pick-text"></span><input type="file" multiple name="cover" aria-label="Tambah foto karya" aria-describedby="photo-hint photo-note photo-error" accept="image/jpeg,image/png,image/webp"></label></div>
<div id="photo-hint"></div>
<div id="photo-note">Tanpa foto, galeri menampilkan pratinjau tautan atau sampul sementara.${project ? "" : " Saat karya terbit, Dots yang terhubung bisa memasang ilustrasi sebagai sampul. Kamu bisa mengganti atau menghapusnya saat mengedit karya."}</div>
<div class="automatic" hidden><img hidden alt="Sampul otomatis"><span role="status"></span>${button("Coba lagi", "retry-cover")}</div>
<div data-testid="photo-list" role="group" aria-label="Pilih foto untuk diatur"></div>
<div class="photo-empty"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="m4 18 5-4 3 2 4-5 5 6"/></svg>Tarik foto ke sini atau pilih Tambah foto.</div>
<div class="photo-details">
<div class="photo-name"><strong></strong><span></span></div>
<div class="photo-tools">
${button("←", "earlier", "", 'aria-label="Majukan foto" title="Majukan foto"')}
${button("→", "later", "", 'aria-label="Mundurkan foto" title="Mundurkan foto"')}
${button("Hapus", "remove")}
${button("Jadikan sampul", "make-cover", "primary")}
</div></div>
<div id="photo-error" role="alert"></div>
<div class="photo-notice"><span role="status" id="photo-status"></span>${button("Urungkan", "undo", "plain")}</div>
</section>
${field("built", "Tentang karya", "Apa yang kamu buat dan untuk siapa?")}
${field("codex", "Peran Codex", "Bagaimana Codex membantumu? Ceritakan satu contoh.")}
${field("tools", "Alat", "Misalnya TypeScript, Blender", 300, "optional")}
${field("challenge", "Tantangan", "Apa bagian tersulitnya?", 3000, "optional")}

${project ? "" : `<label class="check"><input type="checkbox" required name="own" data-testid="own-work"> <span class="consent">Ini karya saya dan boleh dipublikasikan atas nama ${esc(maker)}. <span>(wajib)</span></span></label>`}
</fieldset><p role="alert"></p><span role="status" id="publish-status" class="sr"></span><div class="actions"><ui-button><button data-slot="button" type="submit" class="primary" data-testid="submit-project">${project ? "Simpan perubahan" : "Terbitkan karya"}</button></ui-button>${project ? '<a class="intent" href="' + detail + '">Batal</a>' : ""}</div></div>
<aside><div class="kicker">Pratinjau</div><div id="preview"></div></aside></form>`,
  );
  const form = $<HTMLFormElement>("form"),
    fieldset = $<HTMLFieldSetElement>("fieldset"),
    file = $<HTMLInputElement>("[name=cover]"),
    alert = $("p[role=alert]", form);
  const key = crypto.randomUUID();
  type Photo = {
    tile?: HTMLElement;
    name: string;
    file?: File;
    url: string;
    key?: string;
    digest?: string;
    cover?: string;
    upload?: string;
  };
  const photos: Photo[] =
    project?.photos
      .filter(
        (url) => !url.startsWith(autoCoverPrefix) && url !== fallbackCover,
      )
      .map((url, i) => ({
        name: "Foto tersimpan " + (i + 1),
        cover: url,
        url,
      })) ?? [];
  if (project) {
    document.title = "Edit karya · " + project.name;
    const youtube = project.youtube
      ? "https://youtu.be/" + project.youtube
      : "";
    const tweet = project.tweet
      ? "https://x.com/i/web/status/" + project.tweet
      : "";
    // Publication may have synthesized the primary link from either media field.
    const url = [
      project.youtubeUrl ?? youtube,
      project.tweetUrl ?? tweet,
    ].includes(project.url)
      ? ""
      : project.url;
    const values = {
      ...project,
      url,
      youtube:
        project.youtubeUrl ??
        (providerId(url, "youtube") === project.youtube ? "" : youtube),
      tweet:
        project.tweetUrl ??
        (providerId(url, "tweet") === project.tweet ? "" : tweet),
    };
    for (const key of [
      "name",
      "category",
      "built",
      "codex",
      "tools",
      "challenge",
      "url",
      "youtube",
      "tweet",
    ] as const) {
      $<HTMLInputElement>("[name=" + key + "]", form).value = values[key];
    }
    $("h1").focus();
  }

  let automatic: Photo | undefined;
  const previewUrl = () => photos[0]?.url ?? automatic?.url ?? fallbackCover;
  const preview = () => {
    const url = previewUrl();
    const data = new FormData(form);
    const sample = {
      id: "preview",
      maker: project?.maker ?? maker,
      name: String(data.get("name") || "Nama karya"),
      category: (data.get("category") || "other") as Category,
      votes: 0,
      voted: 0,
      featured: null,
      cover: url,
      codexExcerpt: Array.from(String(data.get("codex") || "").trim())
        .slice(0, 180)
        .join(""),
    };
    $("#preview").innerHTML = card(sample, 0, "preview");
    const article = $("article", form);
    if (article) {
      article.inert = true;
      article.querySelectorAll("a").forEach((a) => a.removeAttribute("href"));
    }
  };
  const drop = $(".drop"),
    message = $("#photo-error"),
    status = $("#photo-status"),
    submit = $<HTMLButtonElement>("[type=submit]", form);
  const list = $("[data-testid=photo-list]");
  const control = (id: string) =>
    $<HTMLButtonElement>("[data-testid=" + id + "]", drop);
  let selected = 0;
  let needsReload = false;
  let removed: { item: Photo; index: number } | undefined;
  let total = 0,
    done = 0,
    disposed = false;
  function forgetRemoved() {
    if (removed) URL.revokeObjectURL(removed.item.url);
    removed = undefined;
  }
  window.addEventListener("pagehide", (e) => {
    if (e.persisted) return;
    disposed = true;
    clearTimeout(timer);
    if (automatic) URL.revokeObjectURL(automatic.url);
    forgetRemoved();
    photos.forEach((p) => URL.revokeObjectURL(p.url));
  });
  const fullHint = "Enam foto dipilih. Hapus satu untuk menambah foto.";
  const panel = $(".automatic", drop),
    caption = $("span", panel),
    retry = control("retry-cover"),
    picture = $<HTMLImageElement>("img", panel);
  picture.remove();
  panel.prepend(wave);
  const loading = panel.firstElementChild as HTMLElement;
  let timer: number | undefined,
    generation = 0,
    signature = "",
    previous = "",
    resolved: ReturnType<typeof resolveSource> | undefined;
  const savedSources = project ? candidates(new FormData(form)).join(",") : "";
  function syncCover(force = false) {
    const data = photos.length || total ? null : new FormData(form);
    const sources = data ? candidates(data) : [];
    const title = String(data?.get("name") || "").trim();
    const key = sources.join(",");
    const next = key ? JSON.stringify([key, title]) : "";
    if (!force && signature === next) return;
    signature = next;
    const turn = ++generation;
    clearTimeout(timer);
    if (automatic) URL.revokeObjectURL(automatic.url);
    automatic = undefined;
    panel.hidden = !key;
    picture.hidden = true;
    picture.remove();
    loading.hidden = false;
    retry.parentElement!.hidden = true;
    caption.textContent = key ? "Menyiapkan sampul…" : "";
    if (!key) {
      resolved = undefined;
      return;
    }
    if (
      !force &&
      project?.cover.startsWith(autoCoverPrefix) &&
      title === project.name &&
      key === savedSources
    ) {
      automatic = {
        name: "Sampul otomatis",
        url: project.cover,
        cover: project.cover,
      };
      panel.prepend(picture);
      picture.src = project.cover;
      picture.hidden = false;
      loading.hidden = true;
      caption.textContent = "Sampul otomatis tersimpan";
      return;
    }
    timer = window.setTimeout(
      async () => {
        try {
          if (force || key !== previous || !resolved) {
            previous = key;
            resolved = resolveSource(sources);
          }
          const { source, thumbnail } = await resolved;
          if (turn !== generation || disposed) return;
          const canvas = await artwork(
            title || "Nama karya",
            project?.maker ?? maker!,
          );
          const file = await encode(canvas);
          const hash = Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(title),
              ),
            ),
            (b) => b.toString(16).padStart(2, "0"),
          ).join("");
          if (turn !== generation || disposed) return;
          automatic = {
            name: "Sampul otomatis",
            file,
            key: crypto.randomUUID(),
            url: thumbnail ?? URL.createObjectURL(file),
            upload: "covers?source=" + source + "&title=" + hash,
          };
          panel.prepend(picture);
          picture.src = automatic.url;
          picture.hidden = false;
          caption.textContent = thumbnail
            ? "Sampul otomatis dari YouTube"
            : "Sampul otomatis untuk pos X";
        } catch (err) {
          if (turn !== generation || disposed) return;
          resolved = undefined;
          caption.textContent =
            err instanceof Failure && err.status === 429
              ? err.message
              : "Pratinjau belum tersedia. Kamu tetap bisa melanjutkan tanpa foto.";
          retry.parentElement!.hidden = false;
        }
        loading.hidden = true;
        render();
      },
      force ? 0 : 420,
    );
  }
  retry.onclick = () => {
    syncCover(true);
    render();
    file.focus();
  };
  function render(focus = false) {
    syncCover();
    const count = photos.length,
      full = count === maxPhotos,
      active = photos[selected];
    if (full && document.activeElement === file) focus = true;
    if (full) forgetRemoved();
    status.classList.toggle("sr", full);
    file.disabled = full;
    $("#photo-note").hidden = count > 0;
    file.setAttribute(
      "aria-label",
      automatic ? "Ganti sampul" : "Tambah foto karya",
    );
    $("#photo-count").textContent = automatic
      ? "Otomatis"
      : full
        ? ""
        : count + " dari " + maxPhotos;
    $(".picker").hidden = full;
    $("#pick-text").textContent = automatic ? "Ganti sampul" : "+ Tambah foto";
    $("#photo-hint").textContent = full
      ? fullHint
      : automatic
        ? "Unggah foto untuk mengganti sampul otomatis."
        : "Pilih hingga 6 foto. JPEG, PNG, WebP · Maks. 3 MiB dan 24 MP per foto.";
    // Keep the same button and image while other photos arrive.
    photos.forEach((p, i) => {
      if (!p.tile) {
        const template = document.createElement("template");
        template.innerHTML = button(
          '<img alt="" src="' + esc(p.url) + '"><span></span>',
          "thumbnail",
          "photo",
        );
        p.tile = template.content.firstElementChild as HTMLElement;
      }
      const tile = $("button", p.tile);
      tile.dataset.index = String(i);
      tile.setAttribute(
        "aria-label",
        `Foto ${i + 1}, ${p.name}${i === 0 ? ", sampul" : ""}`,
      );
      tile.setAttribute("aria-pressed", String(i === selected));
      $("span", tile).textContent = i === 0 ? "Sampul" : String(i + 1);
      if (list.children[i] !== p.tile)
        list.insertBefore(p.tile, list.children[i] ?? null);
    });
    while (list.childElementCount > count) list.lastElementChild!.remove();
    $(".photo-empty").hidden = !!active || !panel.hidden;
    $(".photo-details").hidden = !active;
    control("undo").parentElement!.hidden = !removed;
    control("undo").disabled = !!total;
    if (active) {
      $(".photo-name strong").textContent = active.name;
      $(".photo-name span").textContent =
        "Foto " + (selected + 1) + " dari " + count;
      control("earlier").disabled = !!total || selected === 0;
      control("later").disabled = !!total || selected === count - 1;
      control("make-cover").disabled = !!total || selected === 0;
      control("make-cover").textContent =
        selected === 0 ? "Sampul saat ini" : "Jadikan sampul";
      control("remove").disabled = !!total;
      control("remove").setAttribute("aria-label", "Hapus " + active.name);
    }
    if (
      (form
        .querySelector<HTMLImageElement>("#preview img")
        ?.getAttribute("src") ?? "") !== previewUrl()
    )
      preview();
    if (focus) ($("[aria-pressed=true]", list) ?? file).focus();
  }
  drop.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button");
    if (!b || fieldset.disabled || b.disabled) return;
    const action = b.dataset.testid;
    if (action === "thumbnail") {
      selected = Number(b.dataset.index);
      if (!total) status.textContent = "Foto " + (selected + 1) + " dipilih.";
    } else if (total) return;
    else if (action === "undo" && removed) {
      selected = removed.index;
      photos.splice(selected, 0, removed.item);
      removed = undefined;
      status.textContent =
        "Foto dikembalikan ke posisi " + (selected + 1) + ".";
    } else if (action === "remove") {
      forgetRemoved();
      removed = { index: selected, item: photos.splice(selected, 1)[0] };
      selected = Math.max(0, Math.min(selected, photos.length - 1));
      status.textContent = "Foto dihapus. Tersisa " + photos.length + " foto.";
      message.textContent = "";
    } else if (
      action === "earlier" ||
      action === "later" ||
      action === "make-cover"
    ) {
      const [item] = photos.splice(selected, 1);
      selected =
        action === "make-cover"
          ? 0
          : selected + (action === "earlier" ? -1 : 1);
      photos.splice(selected, 0, item);
      status.textContent =
        selected === 0
          ? "Foto ini kini jadi sampul."
          : "Foto dipindah ke posisi " + (selected + 1) + ".";
    } else return;
    render(true);
  };
  let queue = Promise.resolve();
  function progress() {
    status.textContent =
      "Menyiapkan foto · " + done + " dari " + total + " selesai.";
  }
  function choose(files: FileList | null) {
    if (needsReload || !files?.length || fieldset.disabled) return;
    const batch = Array.from(files);
    file.value = "";
    if (!total) message.textContent = alert.textContent = "";
    total += batch.length;
    submit.disabled = true;
    progress();
    render();
    queue = queue.then(async () => {
      for (const [index, f] of batch.entries()) {
        if (disposed) return;
        if (photos.length === maxPhotos) {
          message.append("Maksimal enam foto. Hapus satu untuk menggantinya.");
          done += batch.length - index;
          break;
        }
        try {
          if (
            !f.size ||
            f.size > maxCover ||
            !["image/jpeg", "image/png", "image/webp"].includes(f.type)
          )
            throw new Error("Pilih JPEG, PNG, atau WebP hingga 3 MiB.");
          const prepared = await preparePhoto(f);
          const digest = Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                await prepared.arrayBuffer(),
              ),
            ),
          ).join(",");
          if (disposed) return;
          if (photos.some((p) => p.digest === digest))
            throw new Error("Foto ini sudah dipilih. Pilih foto lain.");
          if (removed?.item.digest === digest) {
            removed.item.name = f.name;
            photos.push(removed.item);
            removed = undefined;
          } else
            photos.push({
              file: prepared,
              name: f.name,
              key: crypto.randomUUID(),
              digest,
              url: URL.createObjectURL(prepared),
            });
          render();
        } catch (e) {
          const line = document.createElement("div");
          line.textContent = f.name + ": " + errorText(e);
          message.append(line);
        }
        done++;
        progress();
      }
      if (done === total) {
        done = total = 0;
        submit.disabled = false;
        status.textContent =
          photos.length === maxPhotos
            ? fullHint
            : photos.length
              ? photos.length + " foto siap."
              : "";
        render();
      }
    });
  }
  preview();
  render();
  file.onchange = () => choose(file.files);
  drop.ondragover = (e) => {
    e.preventDefault();
    if (!fieldset.disabled) drop.classList.add("drag");
  };
  drop.ondragleave = () => drop.classList.remove("drag");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("drag");
    const files = e.dataTransfer?.files;
    choose(files ?? null);
  };
  let attempted = false;
  function validate(data: FormData) {
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const url = value("url"),
      youtube = value("youtube"),
      tweet = value("tweet");
    const errors: Record<string, string> = {};
    if (!value("name")) errors.name = "Isi nama karya.";
    if (!value("category")) errors.category = "Pilih kategori karya.";
    if (!url && !youtube && !tweet)
      errors.url = "Isi tautan karya, video YouTube, atau pos X.";
    else if (url && !safeLink(url))
      errors.url =
        "Gunakan tautan https:// tanpa nama pengguna atau kata sandi.";
    if (youtube && !providerId(youtube, "youtube"))
      errors.youtube = "Masukkan tautan video dari youtube.com atau youtu.be.";
    if (tweet && !providerId(tweet, "tweet"))
      errors.tweet =
        "Salin tautan langsung ke pos di x.com atau twitter.com.";
    if (!value("built")) errors.built = "Ceritakan apa yang kamu buat.";
    if (!value("codex")) errors.codex = "Jelaskan bagaimana Codex membantumu.";
    if (!project && !data.has("own"))
      errors.own =
        "Centang kotak ini untuk mengonfirmasi kepemilikan dan izin publikasi.";
    let first: HTMLElement | undefined;
    for (const el of form.querySelectorAll<HTMLInputElement>(
      "input:not([type=file]),textarea,select",
    )) {
      const id = el.name + "-error";
      const error = errors[el.name];
      let hint = form.querySelector<HTMLElement>("#" + id);
      if (!error) {
        hint?.remove();
        el.removeAttribute("aria-invalid");
        el.removeAttribute("aria-describedby");
        continue;
      }
      first ??= el;
      if (!hint) {
        hint = document.createElement("span");
        hint.id = id;
        hint.className = "field-error";
        // Keep the error out of the label's name. aria-describedby supplies it separately.
        hint.setAttribute("aria-hidden", "true");
        const label = el.closest("label")!;
        (label.querySelector(".consent") ?? label).append(hint);
      }
      hint.textContent = error;
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-describedby", id);
    }
    return first;
  }
  form.oninput = (e) => {
    if (!needsReload) alert.textContent = "";
    if (attempted && !needsReload) validate(new FormData(form));
    if (
      !needsReload &&
      ["name", "url", "tweet", "youtube"].includes(
        (e.target as HTMLInputElement).name,
      )
    )
      render();
    if (
      ["name", "category", "codex"].includes(
        (e.target as HTMLInputElement).name,
      )
    )
      preview();
  };
  let pending: Record<string, unknown> | undefined;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (needsReload || submit.disabled) return;
    if (pending) return publish();
    render();
    const data = new FormData(form);
    attempted = true;
    const invalid = validate(data);
    alert.dataset.testid = "form-error";
    if (invalid) {
      alert.textContent = "Periksa isian yang ditandai.";
      invalid.focus();
      return;
    }
    data.delete("cover");
    return publish(data);
  };
  async function publish(data?: FormData) {
    fieldset.disabled = submit.disabled = true;
    alert.textContent = "";
    const show = (label: string) => {
      submit.textContent = $("#publish-status").textContent = label;
    };
    const replay = !!pending;
    try {
      if (!pending && data) {
        const selectedPhotos = photos.length
          ? photos
          : automatic
            ? [automatic]
            : [];
        let acknowledged = selectedPhotos.filter((p) => p.cover).length;
        for (const p of selectedPhotos) {
          if (p.cover) continue;
          show(
            "Mengunggah foto · " +
              acknowledged +
              " dari " +
              selectedPhotos.length +
              " selesai",
          );
          try {
            p.cover = (
              await request<{ cover: string }>(
                p.upload ?? "covers",
                "POST",
                p.file,
                p.key,
              )
            ).cover;
          } catch (err) {
            if (
              !p.upload ||
              !(err instanceof Failure) ||
              ![422, 429].includes(err.status)
            )
              throw err;
            selectedPhotos.length = 0;
            break;
          }
          acknowledged++;
        }
        pending = {
          ...Object.fromEntries(data),
          own: true,
          cover: selectedPhotos[0]?.cover,
          photos: selectedPhotos.map((p) => p.cover),
          requestKey: key,
          ...(project ? { revision: project.revision } : {}),
        };
      }
      show(project ? "Menyimpan perubahan…" : "Menerbitkan karya…");
      const save = () =>
        request<{ id: string; slug?: string | null }>(
          project ? "projects/" + project.id : "projects",
          project ? "PUT" : "POST",
          pending,
        );
      const result = await save().catch((err) => {
        // Change the payload only after a definitive provider rejection, never on replay.
        if (
          replay ||
          !(err instanceof Failure) ||
          ![422, 429].includes(err.status) ||
          typeof pending?.cover !== "string" ||
          !pending.cover.startsWith(autoCoverPrefix)
        )
          throw err;
        pending = { ...pending, cover: undefined, photos: [] };
        return save();
      });
      location.replace("/projects/" + (result.slug ?? result.id));
    } catch (err) {
      if (
        project &&
        err instanceof Failure &&
        (err.status === 401 ||
          err.status === 403 ||
          (pending && err.status === 409))
      ) {
        fieldset.disabled = false;
        needsReload = true;
        drop
          .querySelectorAll<HTMLInputElement | HTMLButtonElement>(
            "button,input",
          )
          .forEach((el) => (el.disabled = true));
        alert.textContent =
          err.status === 401
            ? "Sesi berakhir. Salin perubahanmu sebelum masuk kembali."
            : err.message;
        const reload = document.createElement("a");
        reload.className = "primary";
        reload.href = location.pathname;
        reload.textContent =
          err.status === 409 ? "Muat versi terbaru" : "Muat ulang";
        submit.parentElement!.replaceWith(reload);
        reload.focus();
        $("#publish-status").textContent = "";
        return;
      }
      // Only a definitive rejection of the initial write permits editing again.
      if (
        !replay &&
        err instanceof Failure &&
        err.status >= 400 &&
        err.status < 500
      )
        pending = undefined;
      fieldset.disabled = !!pending;
      submit.disabled = false;
      alert.textContent =
        errorText(err) +
        (pending
          ? project
            ? " Status penyimpanan belum pasti. Coba lagi dengan data yang sama."
            : " Status terbit belum pasti. Coba lagi dengan data yang sama."
          : "");
      show("Coba lagi ↗");
    }
  }
}

async function preparePhoto(file: File) {
  // Decode with the browser's EXIF orientation. Only canvas pixels leave this page.
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () =>
        reject(new Error("Gambar tidak valid. Pilih gambar lain."));
    });
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h || w * h > 24e6)
      throw new Error("Gunakan gambar hingga 24 megapiksel.");
    const scale = Math.min(1, 1920 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Gambar tidak dapat diproses. Coba gambar lain.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await encode(canvas);
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

async function encode(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.9),
  );
  if (!blob?.size || blob.size > maxCover || blob.type !== "image/webp")
    throw new Error(
      "Ekspor WebP gagal. Coba foto lebih kecil atau gunakan peramban lain.",
    );
  // Some browsers add an ICC profile even to an opaque sRGB canvas.
  // Transfer just the lossy frame, with a fresh minimal RIFF envelope.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  for (let i = 12; i + 8 <= bytes.length;) {
    const length = view.getUint32(i + 4, true);
    const end = i + 8 + length + (length & 1);
    if (end > bytes.length) break;
    if (view.getUint32(i) === 0x56503820) {
      const header = new TextEncoder().encode("RIFF    WEBP");
      new DataView(header.buffer).setUint32(4, 4 + end - i, true);
      return new File([header, bytes.subarray(i, end)], "cover.webp", {
        type: "image/webp",
      });
    }
    i = end;
  }
  throw new Error("Ekspor WebP gagal. Coba peramban lain.");
}
