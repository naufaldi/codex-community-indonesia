import { bundle } from "./build.mjs";
import { build } from "esbuild";
import { readFile, copyFile, cp, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
export async function buildSites() {
  const dir = await bundle(false);
  const assets = {};
  const types = {
    html: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    webp: "image/webp",
  };
  for (const name of [
    "index.html",
    "privasi.html",
    "meetup.html",
    "events/community.webp",
    "events/astra.webp",
    "events/devday.webp",
    "events/build-week.webp",
    "events/jakarta.webp",
    "app.js",
    "style.css",
    "web.css",
    "dots/community-dots.webp",
    "dots/poster-alfred.webp",
    "dots/poster-iggy.webp",
    "dots/poster-felipe.webp",
    "dots/poster-todd.webp",
  ]) {
    const path = name === "index.html" ? name : name.replace(/\.html$/, "");
    assets["/" + path] = [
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
    define: { __ASSETS__: JSON.stringify(assets) },
  });
  return dir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("Sites built", await buildSites());
