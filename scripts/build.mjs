import { build } from "esbuild";
import { mkdir, readFile, writeFile, copyFile, cp } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function bundle(local = false) {
  const dir = resolve(local ? ".wrangler/demo-build" : "dist");
  const pub = dir + "/public";
  await mkdir(pub, { recursive: true });
  const options = {
    bundle: true,
    format: "esm",
    target: "es2022",
    minify: true,
  };
  await Promise.all([
    build({
      ...options,
      entryPoints: [local ? "local/worker.ts" : "src/worker/index.ts"],
      outfile: dir + "/worker.js",
      external: ["node:*"],
      conditions: ["workerd", "worker"],
    }),
    build({
      ...options,
      entryPoints: ["src/web/main.ts"],
      outfile: pub + "/app.js",
      define: { __LOCAL__: String(local) },
    }),
    ...["privasi.html", "web.css", "style.css", "_headers"].map((f) =>
      copyFile("src/web/" + f, pub + "/" + f),
    ),
    cp("src/web/dots", pub + "/dots", { recursive: true }),
    cp("src/web/events", pub + "/events", { recursive: true }),
    local && cp("local/art", pub + "/art", { recursive: true }),
  ]);
  const shell = (await readFile("src/web/index.html", "utf8")).replace(
    "<!--sprite-->",
    await readFile("src/web/meetup-mascots.svg", "utf8"),
  );
  // Render the public archive at build time so it can be read and shared without JS.
  async function page(name, title, description, content) {
    const body = await readFile("src/web/" + content, "utf8");
    await writeFile(
      pub + "/" + name,
      shell
        .replace("{{title}}", title)
        .replace("{{description}}", description)
        .replace("<!--content-->", () => body),
    );
  }
  await page(
    "index.html",
    "Codex Community Indonesia",
    "Jelajahi karya kreator Indonesia yang dibuat dengan Codex. Masuk untuk mengirim karya dan memberi dukungan pada karya favoritmu.",
    "loading.html",
  );
  await page(
    "meetup.html",
    "Meetup · Codex Community Indonesia",
    "Temui komunitas Codex Indonesia di Jakarta dan online. Lihat meetup sebelumnya dan cek jadwal berikutnya di Luma.",
    "meetup.html",
  );
  return dir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("Built", await bundle());
