import {
  categories,
  fallbackCover,
  maxCover,
  maxPhotos,
  providerId,
  safeLink,
} from "../shared";
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function check(
  condition: unknown,
  status = 400,
  message = "Periksa kembali isianmu.",
): asserts condition {
  if (!condition) throw new Problem(status, message);
}
export async function bytes(r: Request | Response, max: number) {
  const reader = r.body?.getReader();
  check(reader);
  const buf = new Uint8Array(max);
  let n = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > max) void reader.cancel();
    check(
      n + value.length <= max,
      413,
      "Ukuran berkas atau data melebihi batas.",
    );
    buf.set(value, n);
    n += value.length;
  }
  return buf.subarray(0, n);
}
export async function json(r: Request) {
  check(
    r.headers.get("content-type")?.split(";")[0] === "application/json",
    415,
  );
  const data = await bytes(r, 32768);
  try {
    const item = JSON.parse(new TextDecoder().decode(data));
    if (item && typeof item === "object" && !Array.isArray(item))
      return item as Record<string, unknown>;
  } catch {}
  throw new Problem(400, "Data tidak valid.");
}
export async function metadata(r: Request) {
  const body = await json(r);
  const editing = r.method === "PUT";
  const revision = editing ? body.revision : 0;
  check(
    typeof revision === "number" &&
      Number.isSafeInteger(revision) &&
      revision >= 0 &&
      revision < Number.MAX_SAFE_INTEGER,
  );
  if (editing) check(Array.isArray(body.photos));
  const text = (key: string, max = 3000, optional = false) => {
    const raw = body[key] ?? "";
    check(
      typeof raw === "string" && raw.length <= max && (optional || raw.trim()),
      400,
      "Lengkapi kolom wajib dan periksa panjang teks.",
    );
    return raw.trim();
  };
  const name = text("name", 100),
    category = text("category", 12),
    built = text("built"),
    codex = text("codex"),
    tools = text("tools", 300, true),
    challenge = text("challenge", 3000, true),
    work = text("url", 2048, true),
    video = text("youtube", 2048, true),
    post = text("tweet", 2048, true),
    cover = text("cover", 64, true),
    key = text("requestKey", 64);
  check(
    Object.keys(body).every((k) =>
      [
        ...(editing ? ["revision"] : []),
        "own",
        "requestKey",
        "name",
        "category",
        "built",
        "codex",
        "tools",
        "challenge",
        "url",
        "cover",
        "photos",
        "youtube",
        "tweet",
      ].includes(k),
    ),
  );
  check(
    body.own === true &&
      categories.some((c) => c === category) &&
      /^[a-z0-9-]{16,64}$/i.test(key) &&
      (body.cover === undefined || !!cover),
  );
  const photos =
    body.photos === undefined ? (cover ? [cover] : []) : body.photos;
  check(
    Array.isArray(photos) &&
      photos.length <= maxPhotos &&
      (photos[0] ?? "") === cover &&
      new Set(photos).size === photos.length &&
      photos.every(
        (v) =>
          typeof v === "string" &&
          /^\/api\/covers\/(?:auto\/)?[a-f0-9-]{36}$/.test(v),
      ),
    400,
    "Periksa urutan foto dan hapus foto ganda.",
  );
  const youtube = providerId(video || work, "youtube"),
    tweet = providerId(post || work, "tweet");
  check(!video || youtube, 400, "Periksa tautan YouTube.");
  check(!post || tweet, 400, "Periksa tautan X atau Twitter.");
  const url = work || video || post;
  const sources = video || post ? [video || null, post || null] : [];
  check(safeLink(url), 400, "Sertakan tautan HTTPS tanpa kredensial.");
  const fields = [
    name,
    category,
    cover || fallbackCover,
    built,
    codex,
    tools,
    challenge,
    url,
  ];
  const flat = body.photos === undefined && !video && !post;
  // Always include the source array, even when empty, to distinguish new
  // receipts from the four-element, provider-ID-only format.
  const payload = JSON.stringify(
    flat ? fields : [fields, photos, youtube, tweet, sources],
  );
  const legacyPayload = () => {
    if (flat) return payload;
    const legacyUrl =
      work ||
      (youtube
        ? "https://youtu.be/" + youtube
        : "https://x.com/i/web/status/" + tweet);
    const legacyFields = [...fields.slice(0, -1), legacyUrl];
    return JSON.stringify([legacyFields, photos, youtube, tweet]);
  };
  return {
    revision,
    key,
    fields,
    photos,
    youtube,
    tweet,
    sources,
    payload,
    legacyPayload,
  };
}

// The client flattens transparency. Accept one lossy VP8 key frame only,
// excluding extended chunks (animation, alpha, EXIF, XMP, ICC) by construction.
export async function image(r: Request) {
  const data = await bytes(r, maxCover);
  const mime = r.headers.get("content-type");
  const tag = (start: number) =>
    String.fromCharCode(...data.subarray(start, start + 4));
  const fail = "Unggah foto WebP tanpa metadata atau animasi.";
  check(
    mime === "image/webp" &&
      data.length > 30 &&
      tag(0) === "RIFF" &&
      tag(8) === "WEBP" &&
      tag(12) === "VP8 ",
    415,
    fail,
  );
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const size = view.getUint32(16, true),
    frame = view.getUint32(20, true) & 0xffffff;
  const w = view.getUint16(26, true),
    h = view.getUint16(28, true);
  check(
    view.getUint32(4, true) === data.length - 8 &&
      size + 20 + (size & 1) === data.length &&
      (!(size & 1) || data.at(-1) === 0) &&
      (frame & 17) === 16 &&
      ((frame >> 1) & 7) <= 3 &&
      frame >> 5 > 0 &&
      (frame >> 5) + 10 < size &&
      data[23] === 157 &&
      data[24] === 1 &&
      data[25] === 42 &&
      w > 0 &&
      h > 0 &&
      Math.max(w, h) <= 1920,
    415,
    fail,
  );
  return { data, mime };
}
