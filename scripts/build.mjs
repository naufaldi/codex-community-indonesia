import { build } from "esbuild";
import { mkdir, readFile, rm, copyFile, cp } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function renderTemplates() {
  const shell = (await readFile("src/web/index.html", "utf8")).replace(
    "<!--sprite-->",
    await readFile("src/web/meetup-mascots.svg", "utf8"),
  );
  async function page(content) {
    const body = await readFile("src/web/" + content, "utf8");
    return shell.replace("<!--content-->", () => body);
  }
  return {
    index: await page("loading.html"),
    meetup: await page("meetup.html"),
    privasi: await readFile("src/web/privasi.html", "utf8"),
  };
}
export async function bundle(local = false, templates) {
  templates ??= await renderTemplates();
  const dir = resolve(local ? ".wrangler/demo-build" : "dist");
  const pub = dir + "/public";
  await mkdir(pub, { recursive: true });
  const options = {
    bundle: true,
    format: "esm",
    target: "es2022",
    minify: true,
  };
  // Older builds wrote HTML here. Assets must never serve it ahead of the Worker.
  await Promise.all([
    ...["index.html", "meetup.html", "privasi.html"].map((name) =>
      rm(pub + "/" + name, { force: true }),
    ),
    build({
      ...options,
      entryPoints: [local ? "local/worker.ts" : "src/worker/index.ts"],
      outfile: dir + "/worker.js",
      define: { __TEMPLATES__: JSON.stringify(templates) },
      external: ["node:*"],
      conditions: ["workerd", "worker"],
    }),
    build({
      ...options,
      entryPoints: ["src/web/main.ts"],
      outfile: pub + "/app.js",
      define: { __LOCAL__: String(local) },
    }),
    ...[
      "web.css",
      "style.css",
      "_headers",
      "favicon.svg",
      "favicon-32.png",
      "apple-touch-icon.png",
      "og-card.png",
    ].map((f) => copyFile("src/web/" + f, pub + "/" + f)),
    cp("src/web/dots", pub + "/dots", { recursive: true }),
    cp("src/web/events", pub + "/events", { recursive: true }),
    local && cp("local/art", pub + "/art", { recursive: true }),
  ]);
  return dir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("Built", await bundle());
