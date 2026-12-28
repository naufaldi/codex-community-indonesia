export const categories = ["games", "video", "sites", "apps", "other"] as const;
export const maxCover = 3 * 1024 * 1024;
export type Category = (typeof categories)[number];
export type Card = {
  id: string;
  maker: string;
  slug?: string | null;
  creatorSlug?: string | null;
  creatorId?: string | null;
  name: string;
  category: Category;
  cover: string;
  votes: number;
  voted: number;
  featured: number | null;
  codexExcerpt?: string;
};
export type Portfolio = {
  creator: { creatorSlug?: string | null; creatorId: string; maker: string };
  items: Card[];
  more: boolean;
};
export type Project = Card & {
  canEdit: boolean;
  revision?: number;
  built: string;
  codex: string;
  tools: string;
  challenge: string;
  url: string;
  photos: string[];
  youtube?: string;
  tweet?: string;
  youtubeUrl?: string;
  tweetUrl?: string;
};
export type Session = {
  maker?: string;
  creatorId?: string;
  creatorSlug?: string | null;
  organizer?: boolean;
  publishableKey?: string;
  proxyUrl?: string;
};

export const fallbackCover = "/dots/community-dots.webp";
export const autoCoverPrefix = "/api/covers/auto/";
export const maxPhotos = 6;
export function safeLink(raw: string) {
  if (
    !/^https:\/\/[^/?#@\\]+(?:[/?#]|$)/i.test(raw) ||
    /[\s\\]/.test(raw) ||
    !URL.canParse(raw)
  )
    return;
  const url = new URL(raw);
  if (!url.username && !url.password) return url;
}
export function providerId(raw: string, kind: "youtube" | "tweet") {
  const url = safeLink(raw);
  if (!url || url.port) return;
  const { hostname, pathname, searchParams } = url;
  // Compare the raw path too. URL normalizes dot segments and host escapes.
  if (
    !/^https:\/\/[a-z0-9.\-]+(?::443)?\//i.test(raw) ||
    raw.replace(/^https:\/\/[^/]+/i, "").split(/[?#]/)[0] !== pathname ||
    pathname.includes("%")
  )
    return;
  if (kind === "tweet") {
    if (!/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(hostname)) return;
    return pathname.match(
      /^\/(?:[A-Za-z0-9_]{1,15}|i\/web)\/status\/([1-9]\d{0,19})\/?$/,
    )?.[1];
  }
  const ids = searchParams.getAll("v");
  if (hostname === "youtu.be")
    return !ids.length ? pathname.match(/^\/([\w-]{11})\/?$/)?.[1] : undefined;
  if (!/^(?:(?:www|m)\.)?youtube\.com$/.test(hostname)) return;
  if (pathname === "/watch")
    return ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : undefined;
  return !ids.length
    ? pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/)?.[1]
    : undefined;
}
