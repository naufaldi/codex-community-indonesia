import { bytes } from "./input";

export const encode = (s: string) => new TextEncoder().encode(s);
const base64 = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)));
export function decode(s: string) {
  const raw = atob(s);
  if (btoa(raw) !== s) throw Error();
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
export async function digest(value: unknown) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encode(JSON.stringify(value))),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export type Receiver = {
  url: string;
  secret: string;
  previous?: string;
  until?: number;
};
export function allowed(url: unknown): url is string {
  return (
    typeof url === "string" &&
    /^https:\/\/connectors\.api\.openai\.com\/webhook\/mcp-events\/[A-Za-z0-9_-]{16,128}$/.test(
      url,
    )
  );
}
export function validSecret(secret: unknown): secret is string {
  if (
    typeof secret !== "string" ||
    !secret.startsWith("whsec_") ||
    secret.length > 94
  )
    return false;
  try {
    const n = decode(secret.slice(6)).length;
    return n >= 24 && n <= 64;
  } catch {
    return false;
  }
}
export async function seal(key: CryptoKey, aad: string, value: Receiver) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encode(aad) },
    key,
    encode(JSON.stringify(value)),
  );
  return base64(iv.buffer) + "." + base64(cipher);
}
export async function open(
  key: CryptoKey,
  aad: string,
  sealed: string,
): Promise<Receiver> {
  const [nonce, cipher] = sealed.split(".");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(nonce), additionalData: encode(aad) },
    key,
    decode(cipher),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function signature(secret: string, message: Uint8Array) {
  const key = await crypto.subtle.importKey(
    "raw",
    decode(secret.slice(6)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return "v1," + base64(await crypto.subtle.sign("HMAC", key, message));
}
export async function post(
  receiver: Receiver,
  subscription: string,
  id: string,
  data: object,
  signal: AbortSignal,
) {
  const body = JSON.stringify(data);
  if (!allowed(receiver.url) || encode(body).length > 262144) throw Error();
  const now = Date.now(),
    timestamp = String(Math.floor(now / 1000));
  const message = encode(id + "." + timestamp + "." + body);
  const secrets = [receiver.secret];
  if (receiver.previous && receiver.until && receiver.until > now)
    secrets.push(receiver.previous);
  const signatures = await Promise.all(
    secrets.map((s) => signature(s, message)),
  );
  // Only global Workers fetch has the deployed IP protections. Never follow a Location.
  return fetch(receiver.url, {
    method: "POST",
    redirect: "manual",
    signal,
    body,
    headers: {
      "Content-Type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": signatures.join(" "),
      "X-MCP-Subscription-Id": subscription,
    },
  });
}
export async function verify(receiver: Receiver, id: string) {
  const challenge = crypto.randomUUID(),
    signal = AbortSignal.timeout(3000);
  try {
    const response = await post(
      receiver,
      id,
      crypto.randomUUID(),
      { type: "verification", challenge },
      signal,
    );
    if (!response.ok) {
      void response.body?.cancel();
      return "challenge_failed";
    }
    const echo = JSON.parse(
      new TextDecoder().decode(await bytes(response, 4096)),
    ).challenge;
    if (
      typeof echo === "string" &&
      encode(echo).length === challenge.length &&
      crypto.subtle.timingSafeEqual(encode(echo), encode(challenge))
    )
      return;
  } catch {}
  return signal.aborted ? "timeout" : "challenge_failed";
}
