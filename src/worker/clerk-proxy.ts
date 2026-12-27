import { clerkFrontendApiProxy } from "@clerk/backend/proxy";
import { getCookieSuffix } from "@clerk/shared/keys";
import type { Env } from "./api";

const site = "https://codex-idn.faldi-id.chatgpt.site";
const proxyPath = "/__clerk";
const productionKey =
  "pk_live_" + btoa("clerk.codex-idn.faldi-id.chatgpt.site$");
const cookieNames = [
  "__client",
  "__client_uat",
  "__session",
  "__refresh",
  "__clerk_handshake",
  "__clerk_handshake_nonce",
  "__clerk_redirect_count",
  "__clerk_synced",
];
const allowedHeaders = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "origin",
  "user-agent",
  "clerk-api-version",
  "clerk-js-version",
  "clerk-sdk",
  "x-clerk-sdk",
  "x-clerk-api-version",
  "x-clerk-js-version",
];

export function proxyKeys(request: Request, env: Env) {
  if (env.APP_ORIGIN !== site || new URL(request.url).origin !== site) return;
  const active = env.CLERK_PROXY_URL !== undefined;
  if (
    active &&
    (env.CLERK_PROXY_URL !== site + proxyPath ||
      env.CLERK_PROXY_PUBLISHABLE_KEY !== undefined ||
      env.CLERK_PROXY_SECRET_KEY !== undefined)
  )
    return;
  const publishableKey = active
    ? env.CLERK_PUBLISHABLE_KEY
    : env.CLERK_PROXY_PUBLISHABLE_KEY;
  const secretKey = active ? env.CLERK_SECRET_KEY : env.CLERK_PROXY_SECRET_KEY;
  if (
    !publishableKey ||
    (publishableKey !== productionKey &&
      publishableKey !== productionKey.replace(/=+$/, "")) ||
    !secretKey?.startsWith("sk_live_") ||
    secretKey.length <= 8
  )
    return;
  return { publishableKey, secretKey };
}

export function unavailable(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function validIp(ip: string) {
  if (!ip.includes(":"))
    return (
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) &&
      ip.split(".").every((n) => Number(n) <= 255)
    );
  if (!/^[0-9a-f:.]+$/i.test(ip)) return false;
  try {
    new URL("https://[" + ip + "]");
    return true;
  } catch {
    return false;
  }
}

export async function frontendProxy(request: Request, env: Env) {
  const keys = proxyKeys(request, env);
  if (!keys) return unavailable(503);
  const origin = request.headers.get("origin");
  const read = request.method === "GET" || request.method === "HEAD";
  if (!read && !["POST", "PUT", "PATCH", "DELETE"].includes(request.method))
    return unavailable(405);
  if (origin !== site && (!read || origin !== null)) return unavailable(403);
  // Clerk already rejected this callback, usually because it opened in another
  // browser. Offer a fresh sign-in instead of its raw JSON; nothing is forwarded.
  const url = new URL(request.url);
  if (
    request.method === "GET" &&
    url.pathname === proxyPath + "/v1/oauth_callback" &&
    url.searchParams.get("err_code") === "authorization_invalid" &&
    !url.searchParams.has("code")
  )
    return new Response(null, {
      status: 302,
      headers: {
        Location: site + "/sign-in?error=browser_switch",
        "Cache-Control": "no-store",
      },
    });
  // Only the edge can supply this value. Never fall back to a forwarding chain.
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip || !validIp(ip)) return unavailable(503);
  try {
    const headers = new Headers();
    for (const name of allowedHeaders) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("x-forwarded-for", ip);
    const cookies = request.headers.get("cookie");
    if (cookies) {
      const suffix = await getCookieSuffix(keys.publishableKey);
      const names = new Set(
        cookieNames.flatMap((name) => [name, name + "_" + suffix]),
      );
      const selected = cookies
        .split(";")
        .map((c) => c.trim())
        .filter((c) => c.includes("=") && names.has(c.split("=", 1)[0]));
      if (selected.length) headers.set("cookie", selected.join("; "));
    }
    const response = await clerkFrontendApiProxy(
      new Request(request, { headers }),
      {
        ...keys,
        proxyPath,
        fapiUrl: "https://frontend-api.clerk.dev",
      },
    );
    // The SDK includes fetch exception messages in its 502 payload.
    if (response.status === 502) return unavailable(502);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return unavailable(502);
  }
}
