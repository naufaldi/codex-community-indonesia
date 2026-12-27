import { frontendProxy, proxyKeys, unavailable } from "./clerk-proxy";
import { api, type Env } from "./api";
import { clerk } from "./auth";
import { mcp } from "./mcp";
import { publication } from "./mcp-events";
const worker = api(clerk, undefined, publication);
declare const __ASSETS__: Record<string, [string, string]>;
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return mcp(request, env, ctx);
    if (pathname === "/__clerk" || pathname.startsWith("/__clerk/"))
      return frontendProxy(request, env);
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      if (env.CLERK_PROXY_URL !== undefined && !proxyKeys(request, env)) {
        if (pathname === "/api/session" || request.method !== "GET")
          return unavailable(503);
        // Public reads still work anonymously while configuration is incomplete.
        return worker.fetch(request, { DB: env.DB, COVERS: env.COVERS });
      }
      return worker.fetch(request, env, ctx);
    }
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    const asset =
      __ASSETS__[pathname === "/meetup/" ? "/meetup" : pathname] ??
      (!pathname.includes(".") && !pathname.startsWith("/dots/")
        ? __ASSETS__["/index.html"]
        : undefined);
    if (!asset) return new Response(null, { status: 404 });
    const [type, encoded] = asset;
    return new Response(
      request.method === "HEAD"
        ? null
        : Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
      {
        headers: {
          "Content-Type": type,
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "Cache-Control":
            type === "image/webp" ? "public, max-age=86400" : "no-cache",
        },
      },
    );
  },
};
