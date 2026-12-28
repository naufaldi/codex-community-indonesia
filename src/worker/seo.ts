import { categories, safeLink } from "../shared";
import { credit, orders, publicKeys, projectKey, creatorKey } from "./gallery";

const origin = "https://codex-idn.faldi-id.chatgpt.site";
const brand = "Codex Community Indonesia";
const summary =
  "Jelajahi game, video, situs, dan aplikasi yang dibuat kreator Indonesia dengan Codex.";
const projectId = /^[a-z0-9-]{1,64}$/;
const creatorId = /^[a-f0-9]{32}$/;
const coverPath = /^\/api\/covers\/(?:auto\/)?[a-f0-9-]{36}$/;
const navigation = {
  "/": "Galeri",
  "/featured": "Karya pilihan",
  "/meetup": "Meetup",
  "/privasi": "Kebijakan Privasi",
};
export type Templates = { index: string; meetup: string; privasi: string };

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
function clean(value: string) {
  return value
    .replace(/[\s\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .trim();
}
function excerpt(value: string) {
  const chars = Array.from(clean(value));
  return chars.length > 160
    ? chars.slice(0, 159).join("") + "…"
    : chars.join("");
}
function markdown(value: string) {
  return clean(value).replace(/[!-/:-@[-\x60{-~]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : "\\" + c,
  );
}

type Card = {
  id: string;
  slug: string | null;
  creatorSlug: string | null;
  maker: string;
  creatorId: string | null;
  name: string;
  built: string;
};
type Detail = Card & { cover: string; codex: string; url: string };
// Keep the owner out of results and avoid joining votes or loading photo arrays.
const byline = credit + "," + publicKeys;
function author(row: Card) {
  return row.creatorId && creatorId.test(row.creatorId)
    ? '<a href="/creators/' +
        (row.creatorSlug ?? row.creatorId) +
        '">' +
        escape(row.maker) +
        "</a>"
    : escape(row.maker);
}
type Page = {
  title: string;
  description: string;
  body?: string;
  schema?: "WebSite" | "CollectionPage" | "CreativeWork" | "ProfilePage";
  cover?: string;
  maker?: string;
  status?: number;
  redirect?: string;
};
function unavailable(status: number, title: string): Page {
  return {
    status,
    title,
    description: title,
    body: "<h1>" + title + '</h1><a href="/">Kembali ke galeri</a>',
  };
}
const missing = unavailable(404, "Halaman tidak ditemukan");

async function page(
  db: D1Database,
  path: string,
  params: URLSearchParams,
  head: boolean,
): Promise<Page> {
  if (path === "/meetup")
    return {
      title: "Meetup",
      description:
        "Temui komunitas Codex Indonesia di Jakarta dan online. Lihat meetup sebelumnya dan cek jadwal berikutnya di Luma.",
      schema: "CollectionPage",
    };
  if (path === "/privasi")
    return {
      title: "Kebijakan Privasi",
      description:
        "Pelajari data yang disimpan galeri, informasi yang bisa dilihat orang lain, dan cara meminta penghapusan data.",
    };
  const project = path.match(/^\/projects\/([a-z0-9-]{1,64})(\/edit)?$/);
  if (path === "/submit" || path === "/sign-in" || project?.[2]) {
    const title = project
      ? "Edit karya"
      : path === "/submit"
        ? "Kirim karya"
        : "Masuk";
    return {
      status: 200,
      title,
      description: title,
      body:
        "<h1>" + title + "</h1><p>Aktifkan JavaScript untuk melanjutkan.</p>",
    };
  }
  if (project) {
    const row = await db
      .prepare(
        "SELECT id,name,built,codex,cover,url," +
          byline +
          " FROM projects p WHERE id=" +
          projectKey,
      )
      .bind(project[1], project[1])
      .first<Detail>();
    if (!row) return missing;
    if (row.slug && row.slug !== project[1])
      return { title: "", description: "", redirect: "/projects/" + row.slug };
    const url = safeLink(row.url);
    return {
      title: clean(row.name),
      description: excerpt(row.built + " " + row.codex),
      schema: "CreativeWork",
      maker: row.maker,
      cover: coverPath.test(row.cover) ? row.cover : undefined,
      body: `<article><h1>${escape(row.name)}</h1><p>Oleh ${author(row)}</p>
      <p>${escape(row.built)}</p><h2>Peran Codex</h2><p>${escape(row.codex)}</p>
      ${url ? `<a rel="ugc nofollow noreferrer" href="${escape(url.href)}">Lihat karya</a>` : ""}</article>`,
    };
  }
  const profile = path.match(/^\/creators\/([a-z0-9-]{1,64})$/)?.[1];
  const picks = path === "/featured";
  if (!profile && !picks && path !== "/") return missing;
  // HEAD only needs to establish availability, never sort votes or build cards.
  if (head && !profile) {
    await db.prepare("SELECT 1 FROM projects LIMIT 1").first();
    return { title: brand, description: summary };
  }
  const requested = params.get("view");
  const view = profile
    ? "latest"
    : !picks && (requested === "latest" || requested === "popular")
      ? requested
      : "featured";
  const category =
    !profile && categories.find((c) => c === params.get("category"));
  const n = Number.parseInt(params.get("page") ?? "1", 10);
  const offset = !head && n > 1 && n <= 10000 ? (n - 1) * 24 : 0;
  const conditions = [
    profile ? "owner=" + creatorKey : "",
    view === "featured" ? "featured IS NOT NULL" : "",
    category ? "category=?" : "",
  ].filter(Boolean);
  const query = db
    .prepare(
      "SELECT id,name,substr(built,1,200) AS built," +
        byline +
        (view === "popular"
          ? ",(SELECT count(*) FROM votes WHERE project=p.id) AS votes"
          : "") +
        " FROM projects p " +
        (conditions.length ? "WHERE " + conditions.join(" AND ") : "") +
        " ORDER BY " +
        orders[view] +
        (head ? " LIMIT 1 OFFSET ?" : " LIMIT 24 OFFSET ?"),
    )
    .bind(
      ...(profile ? [profile, profile] : []),
      ...(category ? [category] : []),
      offset,
    );
  const [listing, heading] =
    profile && offset
      ? await db.batch<Card>([
          query,
          db
            .prepare(
              "SELECT " +
                byline +
                " FROM projects p WHERE owner=" +
                creatorKey +
                " ORDER BY " +
                orders.latest +
                " LIMIT 1",
            )
            .bind(profile, profile),
        ])
      : [await query.all<Card>()];
  const { results } = listing;
  const creator = heading?.results[0] ?? results[0];
  if (profile && !creator) return missing;
  if (profile && creator?.creatorSlug && creator.creatorSlug !== profile) {
    const pages = params.getAll("page");
    const query =
      pages.length === 1 && /^(?:[1-9][0-9]{0,3}|10000)$/.test(pages[0])
        ? "?page=" + pages[0]
        : "";
    return {
      title: "",
      description: "",
      redirect: "/creators/" + creator.creatorSlug + query,
    };
  }
  const title = profile
    ? clean(creator!.maker)
    : picks
      ? "Pilihan pengelola"
      : brand;
  const description = profile
    ? excerpt("Karya " + title + " di galeri " + brand + ".")
    : picks
      ? "Lihat karya yang dipilih pengelola dari galeri Codex Indonesia."
      : summary;
  const works = results
    .filter((row) => projectId.test(row.id))
    .map(
      (row) =>
        `<article><h2><a href="/projects/${row.slug ?? row.id}">${escape(row.name)}</a></h2>
        <p>${author(row)}</p><p>${escape(excerpt(row.built))}</p></article>`,
    )
    .join("");
  return {
    title,
    description,
    schema: profile ? "ProfilePage" : picks ? "CollectionPage" : "WebSite",
    body:
      "<h1>" +
      escape(title) +
      "</h1><p>" +
      escape(description) +
      "</p>" +
      (profile || picks
        ? ""
        : '<nav><a href="/">Pilihan</a> <a href="/?view=latest">Terbaru</a> <a href="/?view=popular">Populer</a></nav>') +
      (works || "<p>Belum ada karya.</p>"),
  };
}

function documentHtml(template: string, path: string, p: Page) {
  const title = path === "/" && !p.status ? brand : p.title + " · " + brand;
  const url = origin + path,
    image = origin + (p.cover ?? "/og-card.png");
  const alt = p.cover ? "Sampul karya " + p.title : brand;
  let head = `<title>${escape(title)}</title><meta name="description" content="${escape(p.description)}">`;
  if (p.status) head += '<meta name="robots" content="noindex, nofollow">';
  else {
    head += '<link rel="canonical" href="' + escape(url) + '">';
    const tags = {
      "og:type":
        p.schema === "ProfilePage"
          ? "profile"
          : p.schema === "CreativeWork"
            ? "article"
            : "website",
      "og:site_name": brand,
      "og:locale": "id_ID",
      "og:title": title,
      "og:description": p.description,
      "og:url": url,
      "og:image": image,
      "og:image:alt": alt,
      ...(p.cover
        ? {}
        : {
            "og:image:width": "1200",
            "og:image:height": "630",
            "og:image:type": "image/png",
          }),
      "twitter:card": "summary_large_image",
      "twitter:title": title,
      "twitter:description": p.description,
      "twitter:image": image,
      "twitter:image:alt": alt,
    };
    for (const [key, value] of Object.entries(tags))
      head += `<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${escape(value)}">`;
    // The privacy page stays script-free, including non-executable scripts.
    if (p.schema) {
      const data = {
        "@context": "https://schema.org",
        "@type": p.schema,
        name: p.title,
        description: p.description,
        url,
        image,
        author: p.maker ? { "@type": "Person", name: p.maker } : undefined,
        mainEntity:
          p.schema === "ProfilePage"
            ? { "@type": "Person", name: p.title }
            : undefined,
      };
      head +=
        '<script type="application/ld+json">' +
        JSON.stringify(data).replace(
          /[<>&\u2028\u2029]/g,
          (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
        ) +
        "</script>";
    }
  }
  // With scripting enabled the parser skips the fallback before first paint.
  // Without it, hide the busy shell and expose a separate, non-busy landmark.
  if (p.body) {
    head +=
      "<noscript><style>#status,main[aria-busy]{display:none!important}.ssr-content{overflow-wrap:anywhere}</style></noscript>";
    template = template.replace(
      "</main>",
      () =>
        '</main><noscript><main class="wrap ssr-content">' +
        p.body +
        "</main></noscript>",
    );
  }
  return template
    .replace(/<meta\s+name="description"[^>]*>/i, "")
    .replace(/<title>[^<]*<\/title>/i, () => head);
}

async function sitemap(db: D1Database, head: boolean) {
  const { results } = await db
    .prepare(
      "SELECT id,created," +
        publicKeys +
        " FROM projects p ORDER BY " +
        orders.latest +
        (head ? " LIMIT 0" : " LIMIT 5000"),
    )
    .all<
      { created: number } & Pick<
        Card,
        "id" | "slug" | "creatorId" | "creatorSlug"
      >
    >();
  if (head) return "";
  const paths = new Map<string, string>();
  for (const path of Object.keys(navigation)) paths.set(path, "");
  for (const row of results) {
    if (!projectId.test(row.id)) continue;
    const date = new Date(row.created);
    const modified = Number.isFinite(date.getTime())
      ? "<lastmod>" + date.toISOString() + "</lastmod>"
      : "";
    paths.set("/projects/" + (row.slug ?? row.id), modified);
    if (row.creatorId && creatorId.test(row.creatorId)) {
      const profile = "/creators/" + (row.creatorSlug ?? row.creatorId);
      if (!paths.has(profile)) paths.set(profile, modified);
    }
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    Array.from(
      paths,
      ([path, date]) =>
        "<url><loc>" + escape(origin + path) + "</loc>" + date + "</url>",
    ).join("") +
    "</urlset>"
  );
}

async function llms(db: D1Database, head: boolean) {
  const { results } = await db
    .prepare(
      "SELECT id,name," +
        byline +
        " FROM projects p ORDER BY " +
        orders.latest +
        (head ? " LIMIT 0" : " LIMIT 100"),
    )
    .all<Pick<Card, "id" | "name" | "maker" | "slug">>();
  if (head) return "";
  return [
    "# " + brand,
    "",
    "> " + summary,
    "> A public gallery of projects built with Codex by Indonesian creators.",
    "",
    "## Halaman publik",
    "",
    ...Object.entries(navigation).map(
      ([path, label]) => `- [${label}](${origin}${path})`,
    ),
    "",
    "## API publik (hanya baca)",
    "",
    "- GET /api/projects?view=latest untuk karya terbaru.",
    "- GET /api/projects/{slug-atau-id} untuk detail karya.",
    "- GET /api/creators/{slug-atau-id} untuk karya seorang kreator.",
    "",
    "## Karya terbaru",
    "",
    ...results
      .filter((row) => projectId.test(row.id))
      .map(
        (row) =>
          `- [${markdown(row.name)}](${origin}/projects/${row.slug ?? row.id}) oleh ${markdown(row.maker)}`,
      ),
    "",
  ].join("\n");
}

// Call after API, proxy, MCP and exact static assets. Unknown URLs are real 404s.
export async function servePage(
  request: Request,
  db: D1Database,
  templates: Templates,
): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const path =
    pathname.length > 1 && !pathname.endsWith("//")
      ? pathname.replace(/\/$/, "")
      : pathname;
  function respond(body: string, type: string, status = 200, noindex = false) {
    const headers = new Headers({
      "Content-Type": type + "; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": noindex
        ? "no-store"
        : type === "text/html"
          ? "no-cache"
          : "public, max-age=300",
    });
    if (noindex) headers.set("X-Robots-Tag", "noindex, nofollow");
    if (status === 405) headers.set("Allow", "GET, HEAD");
    return new Response(request.method === "HEAD" ? null : body, {
      status,
      headers,
    });
  }
  if (!["GET", "HEAD"].includes(request.method))
    return respond("", "text/plain", 405, true);
  if (path === "/robots.txt")
    return respond(
      [
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        "Allow: /api/covers/",
        "Disallow: /api/covers/preview",
        "Disallow: /__clerk",
        "Disallow: /mcp",
        "Disallow: /submit",
        "Disallow: /sign-in",
        "Disallow: /*/edit",
        "Sitemap: " + origin + "/sitemap.xml",
        "",
      ].join("\n"),
      "text/plain",
    );
  if (path === "/sitemap.xml" || path === "/llms.txt" || path === "/llm.txt") {
    try {
      return path === "/sitemap.xml"
        ? respond(
            await sitemap(db, request.method === "HEAD"),
            "application/xml",
          )
        : respond(await llms(db, request.method === "HEAD"), "text/markdown");
    } catch {
      return respond("Data belum bisa dimuat.", "text/plain", 503, true);
    }
  }
  const template =
    path === "/privasi"
      ? templates.privasi
      : path === "/meetup"
        ? templates.meetup
        : templates.index;
  const p = await page(db, path, searchParams, request.method === "HEAD").catch(
    () => unavailable(500, "Data belum bisa dimuat"),
  );
  if (p.redirect)
    return new Response(null, {
      status: 301,
      headers: { Location: p.redirect },
    });
  return respond(
    request.method === "HEAD" ? "" : documentHtml(template, path, p),
    "text/html",
    p.status,
    !!p.status,
  );
}
