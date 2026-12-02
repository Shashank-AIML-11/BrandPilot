/**
 * Tracked caption links. A post's website and WhatsApp links go through /r/<code> on the app, which counts the tap and
 * forwards to the brand's own site or WhatsApp. The code is the first 5 bytes of the content item's id (base64url, 7 characters; older links carry all 22)
 * plus one letter: "s" for the website, "w" for WhatsApp. Pure helpers, safe in the browser.
 */
export type LinkKind = "site" | "whatsapp";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function encodeBytes(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    if (b1 !== undefined) out += B64[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    if (b2 !== undefined) out += B64[b2 & 63];
  }
  return out;
}

function decodeBytes(code: string): number[] {
  const vals = [...code].map((c) => B64.indexOf(c));
  const bytes: number[] = [];
  for (let i = 0; i < vals.length; i += 4) {
    const [a, b, c, d] = [vals[i]!, vals[i + 1]!, vals[i + 2], vals[i + 3]];
    bytes.push((a << 2) | (b >> 4));
    if (c !== undefined) bytes.push(((b & 15) << 4) | (c >> 2));
    if (c !== undefined && d !== undefined) bytes.push(((c & 3) << 6) | d);
  }
  return bytes;
}

const hexBytes = (hex: string) => hex.match(/../g)!.map((h) => Number.parseInt(h, 16));

export function encodeItemId(uuid: string): string {
  const hex = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return "";
  return encodeBytes(hexBytes(hex));
}

export function decodeItemId(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return null;
  const bytes = decodeBytes(code);
  if (bytes.length !== 16) return null;
  const h = bytes.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Short form shown in captions: the first 5 bytes of the item id as 7 characters (about a trillion values, so a clash is not a practical concern). */
export function shortItemCode(uuid: string): string {
  const hex = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return "";
  return encodeBytes(hexBytes(hex.slice(0, 10)));
}

/** 10 hex characters that every id of this short code starts with, or null. */
export function shortCodePrefix(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{7}$/.test(code)) return null;
  const bytes = decodeBytes(code);
  if (bytes.length !== 5) return null;
  return bytes.map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** The lowest and highest item id that start with a short code's 10 hex characters, for a range lookup on the id column. */
export function idRangeForPrefix(prefix: string): { lo: string; hi: string } {
  const a = prefix.slice(0, 8);
  const b = prefix.slice(8, 10);
  return { lo: `${a}-${b}00-0000-0000-000000000000`, hi: `${a}-${b}ff-ffff-ffff-ffffffffffff` };
}

export function trackedLink(base: string, itemId: string, kind: LinkKind): string {
  const code = shortItemCode(itemId);
  if (!code) return "";
  return `${base.replace(/\/+$/, "")}/r/${code}${kind === "site" ? "s" : "w"}`;
}

/** "<7 chars>s" or "<7 chars>w" (new) or "<22 chars>s" / "<22 chars>w" (links already published) -> which post and which kind. */
export function parseTrackedCode(path: string): { itemId: string; kind: LinkKind } | { prefix: string; kind: LinkKind } | null {
  const long = /^([A-Za-z0-9_-]{22})([sw])$/.exec(path);
  if (long) {
    const itemId = decodeItemId(long[1]!);
    return itemId ? { itemId, kind: long[2] === "s" ? "site" : "whatsapp" } : null;
  }
  const short = /^([A-Za-z0-9_-]{7})([sw])$/.exec(path);
  if (short) {
    const prefix = shortCodePrefix(short[1]!);
    return prefix ? { prefix, kind: short[2] === "s" ? "site" : "whatsapp" } : null;
  }
  return null;
}

/** Link-preview robots and crawlers open links without a person tapping them: those never count. */
export function isBotAgent(ua: string | null | undefined): boolean {
  const s = String(ua ?? "").toLowerCase();
  if (!s) return true;
  return /bot|crawler|spider|preview|facebookexternalhit|slurp|whatsapp\/|telegram|skype|embedly|quora link|pinterest|headless|curl|wget|python-requests|go-http/.test(s);
}

/** The website with source tags, so the brand's own analytics can see the visit too. */
export function withUtm(url: string, itemId: string): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.has("utm_source")) u.searchParams.set("utm_source", "loviza");
    if (!u.searchParams.has("utm_medium")) u.searchParams.set("utm_medium", "social");
    if (!u.searchParams.has("utm_campaign")) u.searchParams.set("utm_campaign", itemId.slice(0, 8));
    return u.toString();
  } catch {
    return url;
  }
}
