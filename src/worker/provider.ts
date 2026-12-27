import { imageSize } from "image-size";
import { providerId } from "../shared";
import { bytes, check, Problem } from "./input";

export function validSource(source: unknown): asserts source is string {
  check(
    typeof source === "string" &&
      /^(?:tweet:[1-9]\d{0,19}|youtube:[\w-]{11})$/.test(source),
  );
}

// Only IDs cross the trust boundary. Provider HTML and arbitrary image URLs never leave this adapter.
export async function lookup(source: string, ms = 5500) {
  validSource(source);
  const [kind, id] = source.split(":");
  const x = kind === "tweet";
  const signal = AbortSignal.timeout(ms);
  async function get(url: string, type: string, limit: number) {
    const r = await fetch(url, { redirect: "manual", signal });
    if (
      r.status !== 200 ||
      r.headers.get("content-type")?.split(";")[0] !== type
    ) {
      void r.body?.cancel();
      throw Error("Unexpected provider response");
    }
    return bytes(r, limit);
  }
  const endpoint = x
    ? "https://publish.x.com/oembed?url=" +
      encodeURIComponent("https://x.com/i/status/" + id) +
      "&omit_script=true"
    : "https://www.youtube.com/oembed?url=" +
      encodeURIComponent("https://www.youtube.com/watch?v=" + id) +
      "&format=json";
  const value = JSON.parse(
    new TextDecoder().decode(await get(endpoint, "application/json", 65536)),
  );
  check(typeof value.html === "string" && value.html.trim() && !value.error);
  if (x) {
    check(
      value.type === "rich" &&
        ["X", "Twitter"].includes(value.provider_name) &&
        typeof value.url === "string" &&
        providerId(value.url, "tweet") === id,
    );
    return new Uint8Array();
  }
  const url = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
  check(
    value.type === "video" &&
      value.provider_name === "YouTube" &&
      value.thumbnail_url === url &&
      value.thumbnail_width === 480 &&
      value.thumbnail_height === 360,
  );
  const jpeg = await get(url, "image/jpeg", 256 * 1024);
  const size = imageSize(jpeg);
  check(
    size.type === "jpg" &&
      size.width === 480 &&
      size.height === 360 &&
      jpeg.at(-2) === 255 &&
      jpeg.at(-1) === 217,
  );
  return jpeg;
}

export async function verified(
  origin: string,
  source: string,
  author?: { db: D1Database; owner: string },
) {
  validSource(source);
  const cache = await caches.open("provider-v1");
  const key = origin + "/thumbnail/" + source;
  const cached = await cache.match(key);
  if (cached?.ok) return new Uint8Array(await cached.arrayBuffer());
  if (author) {
    const allowed = await author.db
      .prepare(
        `INSERT INTO cover_limits VALUES(?,?,1)
 ON CONFLICT(owner) DO UPDATE SET minute=excluded.minute,
 requests=CASE WHEN minute=excluded.minute THEN requests+1 ELSE 1 END
 WHERE minute<>excluded.minute OR requests<12 RETURNING requests`,
      )
      .bind(author.owner, Math.floor(Date.now() / 60000))
      .first();
    check(
      allowed,
      429,
      "Terlalu banyak percobaan. Tunggu satu menit atau unggah foto.",
    );
  } else if (cached) throw Error("Unavailable");
  try {
    const data = await lookup(source, author ? 5500 : 1800);
    await cache.put(
      key,
      new Response(data, {
        headers: { "Cache-Control": "public, max-age=300" },
      }),
    );
    return data;
  } catch {
    // Suppress repeated public misses, but let authors retry immediately.
    await cache.put(
      key,
      new Response(null, {
        status: 404,
        headers: { "Cache-Control": "public, max-age=30" },
      }),
    );
    throw new Problem(
      422,
      "Sampul belum tersedia. Coba lagi atau unggah foto.",
    );
  }
}
