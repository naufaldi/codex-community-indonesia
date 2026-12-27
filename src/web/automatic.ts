import { providerId } from "../shared";
import { request } from "./client";

async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

let dots: Promise<HTMLImageElement[]> | undefined;
export async function artwork(title: string, maker: string) {
  dots ??= Promise.all(
    ["iggy", "felipe"].map((n) => decode("/dots/poster-" + n + ".webp")),
  ).catch((e) => {
    dots = undefined;
    throw e;
  });
  const [iggy, felipe] = await dots;
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 800;
  const c = canvas.getContext("2d")!;
  const sky = c.createLinearGradient(0, 0, 1200, 800);
  sky.addColorStop(0, "#eef6ff");
  sky.addColorStop(1, "#b2d8ff");
  c.fillStyle = sky;
  c.fillRect(0, 0, 1200, 800);
  for (let x = 580; x < 1200; x += 32) {
    c.fillStyle = "rgba(31,94,182," + (x - 580) / 2900 + ")";
    for (let y = 14; y < 800; y += 32) {
      c.beginPath();
      c.arc(x, y, 3, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.drawImage(iggy, 887, 147, 295, 295);
  c.drawImage(felipe, 682, 302, 490, 490);
  c.fillStyle = "#254e83";
  c.font = "bold 25px Arial,sans-serif";
  c.letterSpacing = "4px";
  c.fillText("CODEX INDONESIA", 74, 100);
  c.letterSpacing = "0px";
  c.fillStyle = "#0b203d";
  // Fit the entire title, including a single long word, in the space beside Felipe.
  let size = 102,
    lines: string[] = [];
  for (; size >= 26; size -= 2) {
    c.font = "bold " + size + "px Arial,sans-serif";
    lines = [];
    let line = "";
    for (const word of title.split(/\s+/)) {
      if (line && c.measureText(line + " " + word).width > 614) {
        lines.push(line);
        line = "";
      }
      if (line) line += " ";
      for (const char of word) {
        if (c.measureText(line + char).width > 614) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
    if (lines.length * size * 1.07 <= 465) break;
  }
  lines.forEach((line, i) =>
    c.fillText(
      line,
      70,
      398 + size * 0.32 + (i - (lines.length - 1) / 2) * size * 1.07,
    ),
  );
  c.font = "34px Arial,sans-serif";
  c.fillStyle = "#25436b";
  const byline = Array.from("Oleh " + maker).slice(0, 100);
  while (c.measureText(byline.join("")).width > 565) byline.pop();
  c.fillText(
    byline.join("") +
      (byline.length < Array.from("Oleh " + maker).length ? "…" : ""),
    74,
    713,
  );
  return canvas;
}

export function candidates(data: FormData) {
  const field = (key: string) => String(data.get(key) || "").trim();
  const work = field("url");
  const youtube = providerId(field("youtube") || work, "youtube");
  const tweet = providerId(field("tweet") || work, "tweet");
  return [
    youtube ? "youtube:" + youtube : "",
    tweet ? "tweet:" + tweet : "",
  ].filter(Boolean);
}

export async function resolveSource(sources: string[]) {
  for (const source of sources) {
    try {
      const { thumbnail } = await request<{ thumbnail?: string }>(
        "covers/preview",
        "POST",
        { source },
      );
      if (source.startsWith("youtube:")) {
        if (!thumbnail) throw Error();
        const image = await decode(thumbnail);
        if (image.naturalWidth !== 480 || image.naturalHeight !== 360)
          throw Error();
      }
      return { source, thumbnail };
    } catch (err) {
      if (source === sources.at(-1)) throw err;
    }
  }
  throw Error();
}
