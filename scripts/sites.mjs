import { bundle, renderTemplates } from "./build.mjs";
import { build } from "esbuild";
import { readFile, copyFile, cp, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
export async function buildSites() {
  const templates = await renderTemplates();
  const dir = await bundle(false, templates);
  const assets = {};
  const types = {
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    webp: "image/webp",
    svg: "image/svg+xml",
    png: "image/png",
  };
  for (const name of [
    "favicon.svg",
    "favicon-32.png",
    "apple-touch-icon.png",
    "og-card.png",
    "events/community.webp",
    "events/astra.webp",
    "events/devday.webp",
    "events/build-week.webp",
    "events/jakarta.webp",
    "app.js",
    "style.css",
    "web.css",
    "dots/codex-id-dot.svg",
    "dots/community-dots.webp",
    "dots/poster-alfred.webp",
    "dots/poster-iggy.webp",
    "dots/poster-felipe.webp",
    "dots/poster-todd.webp",
  ]) {
    assets["/" + name] = [
      types[name.split(".").at(-1)],
      (await readFile(dir + "/public/" + name)).toString("base64"),
    ];
  }
  await mkdir(dir + "/.openai", { recursive: true });
  await copyFile(".openai/hosting.json", dir + "/.openai/hosting.json");
  await cp("drizzle", dir + "/.openai/drizzle", { recursive: true });
  await build({
    entryPoints: ["src/worker/sites.ts"],
    outfile: dir + "/server/index.js",
    format: "esm",
    bundle: true,
    minify: true,
    target: "es2022",
    conditions: ["worker", "workerd"],
    external: ["node:*"],
    define: {
      __TEMPLATES__: JSON.stringify(templates),
      __ASSETS__: JSON.stringify(assets),
    },
  });
  return dir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("Sites built", await buildSites());
