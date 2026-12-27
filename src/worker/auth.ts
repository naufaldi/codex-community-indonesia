import { createClerkClient } from "@clerk/backend";
import type { Env, User } from "./api";
import { proxyKeys } from "./clerk-proxy";
export async function clerk(r: Request, e: Env): Promise<User | null> {
  const token = r.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (
    !token ||
    !e.APP_ORIGIN ||
    !e.CLERK_SECRET_KEY ||
    !e.CLERK_PUBLISHABLE_KEY
  )
    return null;
  const options = {
    telemetry: { disabled: true },
    secretKey: e.CLERK_SECRET_KEY,
    publishableKey: e.CLERK_PUBLISHABLE_KEY,
  };
  try {
    const active = e.CLERK_PROXY_URL !== undefined;
    if (active && !proxyKeys(r, e)) return null;
    const issuer = active
      ? e.CLERK_PROXY_URL!
      : "https://" +
        atob(options.publishableKey.split("_")[2]).replace(/\$$/, "");
    const client = createClerkClient(options);
    const state = await client.authenticateRequest(r, {
      issuer,
      acceptsToken: "session_token",
      jwtKey: e.CLERK_JWT_KEY,
      authorizedParties: [e.APP_ORIGIN],
    });
    // toAuth treats pending sessions as signed out. Require an exact issuer
    // even when a locally configured verification key validates the signature.
    const auth = state.toAuth();
    if (
      !auth?.isAuthenticated ||
      typeof auth.sessionId !== "string" ||
      !auth.sessionId ||
      typeof auth.userId !== "string" ||
      !auth.userId ||
      auth.sessionClaims.iss !== issuer ||
      auth.sessionClaims.azp !== e.APP_ORIGIN
    )
      return null;
    const id = auth.userId;
    return {
      id,
      organizer:
        e.ORGANIZER_IDS?.split(",")
          .map((v) => v.trim())
          .includes(id) ?? false,
      async credit() {
        const user = await client.users.getUser(id);
        return (
          [user.firstName, user.lastName]
            .filter(Boolean)
            .join(" ")
            .trim()
            .slice(0, 100) ||
          user.username?.slice(0, 100) ||
          "Anggota Codex"
        );
      },
    };
  } catch {
    return null;
  }
}
