import type {
  ClerkAppearanceTheme,
  LocalizationResource,
} from "@clerk/shared/types";
import type { Session } from "../shared";
declare global {
  const __LOCAL__: boolean;
}
type Clerk = {
  load(options: {
    ui: { ClerkUI: unknown };
    localization: LocalizationResource;
    appearance: ClerkAppearanceTheme;
    signInUrl?: string;
    allowedRedirectOrigins?: string[];
  }): Promise<void>;
  session?: { id: string; getToken(): Promise<string | null> };
  mountSignIn(
    element: HTMLDivElement,
    options: {
      routing: "hash";
      withSignUp: true;
      forceRedirectUrl: string;
      signUpForceRedirectUrl: string;
    },
  ): void;
  openSignIn(options: {
    withSignUp: boolean;
    forceRedirectUrl: string;
    signUpForceRedirectUrl: string;
  }): void;
  signOut(options: { redirectUrl: string }): Promise<void>;
  addListener(fn: () => void): void;
};
let clerk: Clerk | undefined;
let signingOut: Promise<void> | undefined;
const accounts = __LOCAL__ ? new BroadcastChannel("demo-account") : undefined;
export let session: Session = {};
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
async function withAuthTimeout<T>(pending: Promise<T>) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error("Clerk timeout")),
          5000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function token() {
  try {
    const value =
      clerk?.session && (await withAuthTimeout(clerk.session.getToken()));
    if (value) return value;
  } catch {
    // Provider errors may contain internal details.
  }
  throw new SessionFailure("Sesi tidak dapat diperiksa. Coba lagi.");
}

// Even in the cookie-based demo, public reads must never imply identity.
export function publicRead<T>(path: string) {
  return send<T>(path, "GET", undefined, undefined, undefined, "omit");
}
export class SessionFailure extends Error {}
let invalidated = false;
function invalidate() {
  invalidated = true;
  session = {};
  location.reload();
}
export function currentAccount() {
  return !invalidated && !signingOut;
}
// Hold completed results during sign-out. Only a failed attempt with the
// same session can resume them. logout() handles the error and any redirect.
export async function settledAccount() {
  if (signingOut) await signingOut.catch(() => {});
  return currentAccount();
}
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  uploadKey?: string,
) {
  const bearer = __LOCAL__ ? undefined : await token();
  // A read can wait for the same user. Never queue a write behind logout.
  if (method === "GET" && signingOut) await settledAccount();
  if (!currentAccount()) throw new Error("Sesi berubah.");
  return send<T>(path, method, bearer, data, uploadKey);
}
async function send<T>(
  path: string,
  method: string,
  token?: string,
  data?: unknown,
  uploadKey?: string,
  credentials: RequestCredentials = "same-origin",
): Promise<T> {
  const file = data instanceof File;
  try {
    const res = await fetch("/api/" + path, {
      method,
      credentials,
      headers: {
        ...(uploadKey ? { "Idempotency-Key": uploadKey } : {}),
        ...(token ? { Authorization: "Bearer " + token } : {}),
        "Content-Type": file ? data.type : "application/json",
      },
      body: file ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(file ? 120000 : 20000),
    });
    const value = await res.json();
    if (!res.ok) throw new Failure(res.status, value.error);
    return value;
  } catch (e) {
    if (e instanceof Failure) throw e;
    throw new Error("Koneksi terputus. Periksa jaringan lalu coba lagi.");
  }
}
const signInUrl = "/sign-in";
// Google refuses embedded WebViews, so these apps hand OAuth to another browser
// that lacks the Clerk client cookie. Send the user there before sign-in starts.
export function embeddedBrowser(ua = navigator.userAgent) {
  const apps =
    /TwitterAndroid|Twitter for|FBAN|FBAV|Instagram|\bLine\/|musical_ly|BytedanceWebview/;
  if (/Android/.test(ua) && (/; wv\)/.test(ua) || apps.test(ua)))
    return "android";
  if (/iPhone|iPad|iPod/.test(ua) && apps.test(ua)) return "ios";
}
export function cleanSignInUrl() {
  return location.origin + signInUrl;
}
const returnKey = "clerk-return";
async function loadClerk(pk: string, proxyUrl?: string) {
  if (
    proxyUrl !== undefined &&
    (proxyUrl !== "https://codex-idn.faldi-id.chatgpt.site/__clerk" ||
      proxyUrl !== location.origin + "/__clerk")
  )
    throw new Error("Konfigurasi akun tidak valid.");
  const host = atob(pk.split("_")[2]).replace(/\$$/, "");
  const loadScript = (path: string, key?: string) =>
    new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = (proxyUrl ?? "https://" + host) + "/npm/@clerk/" + path;
      script.async = false;
      script.crossOrigin = "anonymous";
      if (key) {
        script.dataset.clerkPublishableKey = key;
        if (proxyUrl) script.dataset.clerkProxyUrl = proxyUrl;
      }
      script.onload = () => resolve();
      script.onerror = reject;
      document.head.append(script);
    });
  await Promise.all([
    loadScript("ui@1/dist/ui.browser.js"),
    loadScript("clerk-js@6/dist/clerk.browser.js", pk),
  ]);
  const globals = window as unknown as {
    Clerk: Clerk;
    __internal_ClerkUICtor: unknown;
  };
  const protectCheck = {
    title: "Verifikasi akun",
    subtitle: "Tunggu sebentar selama proses verifikasi.",
    loading: "Memverifikasi…",
    retryButton: "Coba lagi",
    restartButton: "Mulai lagi",
    referenceLabel: "Kode referensi",
  };
  await globals.Clerk.load({
    localization: {
      socialButtonsBlockButton: "Masuk dengan {{provider|titleize}}",
      signIn: {
        start: {
          subtitle: "Masuk untuk mengirim karya dan memberi dukungan.",
          subtitleCombined: "Masuk untuk mengirim karya dan memberi dukungan.",
          title: "Masuk ke galeri",
          titleCombined: "Masuk ke galeri",
        },
        protectCheck,
      },
      signUp: { protectCheck },
      unstable__errors: {
        protect_check_execution_failed: "Verifikasi belum selesai. Coba lagi.",
        protect_check_timed_out: "Waktu verifikasi habis. Coba lagi.",
        protect_check_script_load_failed:
          "Verifikasi belum bisa dimuat. Coba lagi.",
      },
    },
    appearance: {
      variables: {
        fontFamily: "var(--ui-font-sans)",
        colorPrimary: "var(--ui-ring)",
      },
      elements: {
        rootBox: { width: "100%" },
        cardBox: {
          width: "100%",
          boxShadow: "none",
          border: "none",
          overflow: "visible",
        },
        card: { padding: "0", boxShadow: "none", gap: "24px", border: "none" },
        header: { gap: "10px" },
        headerTitle: {
          fontSize: "clamp(28px,4vw,36px)",
          letterSpacing: "-0.04em",
          lineHeight: "1.15",
          fontWeight: 600,
        },
        headerSubtitle: {
          fontSize: "16px",
          lineHeight: "1.5",
          color: "var(--ui-muted-foreground)",
          maxWidth: "34ch",
          marginInline: "auto",
        },
        footer: { background: "transparent", padding: "16px 0 0" },
        socialButtonsBlockButton: {
          minHeight: "52px",
          boxShadow: "none",
          border: "1px solid #cdcdcd",
          paddingInline: "10px",
          borderRadius: "var(--ui-radius)",
        },
        socialButtonsBlockButtonText: { fontSize: "16px", fontWeight: 500 },
      },
    },
    ...(proxyUrl
      ? { signInUrl, allowedRedirectOrigins: [location.origin] }
      : {}),
    ui: { ClerkUI: globals.__internal_ClerkUICtor },
  });
  return globals.Clerk;
}
export async function init() {
  if (accounts) accounts.onmessage = invalidate;
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) invalidate();
  });
  session = await send<Session>("session", "GET");
  if (!__LOCAL__ && session.publishableKey) {
    // The public gallery can continue signed out even when the CDN stalls.
    clerk = await withAuthTimeout(
      loadClerk(session.publishableKey, session.proxyUrl),
    );
    const instance = clerk;
    const signed = instance.session?.id;
    instance.addListener(() => {
      if (clerk === instance && !signingOut && instance.session?.id !== signed)
        invalidate();
    });
    try {
      if (signed) {
        const verified = await request<Session>("session");
        if (!verified.maker) throw new Error("Sesi tidak valid.");
        session = verified;
        if (session.proxyUrl && !/^\/sign-in\/?$/.test(location.pathname))
          sessionStorage.removeItem(returnKey);
      }
    } catch (error) {
      // A stalled token must not stall every subsequent public read.
      clerk = undefined;
      throw error;
    }
  }
}
export async function login(account?: string) {
  if (__LOCAL__) {
    await request("session", "POST", { account });
    accounts?.postMessage("changed");
    location.reload();
  } else if (clerk) {
    const target = location.origin + location.pathname + location.search;
    if (session.proxyUrl) {
      if (!/^\/sign-in\/?$/.test(location.pathname)) {
        sessionStorage.setItem(returnKey, target);
        location.assign(signInUrl);
      } else location.reload();
      return;
    }
    await clerk.openSignIn({
      withSignUp: true,
      forceRedirectUrl: target,
      signUpForceRedirectUrl: target,
    });
  } else
    throw new Error(
      "Masuk belum tersedia. Hubungi pengelola untuk mengaktifkan Clerk.",
    );
}
// Carry the initiating page across OAuth without trusting redirect query parameters.
export async function mountAccount(
  element: HTMLDivElement,
  back: HTMLAnchorElement,
) {
  let target = location.origin + "/";
  const stored = sessionStorage.getItem(returnKey);
  if (stored) {
    try {
      const url = new URL(stored);
      if (
        url.origin === location.origin &&
        !url.username &&
        !url.password &&
        /^\/(?:featured|submit|creators\/[a-z0-9-]+|projects\/[a-z0-9-]+(?:\/edit)?)?\/?$/i.test(
          url.pathname,
        )
      )
        target = url.href;
    } catch {
      /* Invalid state returns to the gallery. */
    }
  }
  back.href = target;
  if (target === location.origin + "/")
    back.textContent = "← Kembali ke galeri";
  if (session.maker) {
    sessionStorage.removeItem(returnKey);
    location.replace(target);
    return;
  }
  if (!clerk) throw new Error("Akun tidak dapat dimuat.");
  await clerk.mountSignIn(element, {
    routing: "hash",
    withSignUp: true,
    forceRedirectUrl: target,
    signUpForceRedirectUrl: target,
  });
}
export async function logout() {
  if (__LOCAL__) {
    await request("session", "DELETE");
    accounts?.postMessage("changed");
  } else if (clerk) {
    const instance = clerk;
    if (signingOut) return;
    const signed = instance.session?.id;
    // Set the guard before Clerk can synchronously notify its listeners.
    signingOut = Promise.resolve().then(() =>
      instance.signOut({ redirectUrl: location.origin + "/" }),
    );
    try {
      await signingOut;
      return;
    } catch {
      signingOut = undefined;
      if (clerk === instance && instance.session?.id !== signed) invalidate();
      throw new Error("Gagal keluar. Coba lagi.");
    }
  }
  location.assign("/");
}
