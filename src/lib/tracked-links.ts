/**
 * Tracked caption links. A post's website and WhatsApp links go through /r/<code> on the app, which counts the tap and
 * forwards to the brand's own site or WhatsApp. The code is the content item's id (16 bytes, base64url, 22 characters)
 * plus one letter: "s" for the website, "w" for WhatsApp. Pure helpers, safe in the browser.
 */
export type LinkKind = "site" | "whatsapp";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function encodeItemId(uuid: string): string {
  const hex = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return "";
  const bytes = hex.match(/../g)!.map((h) => Number.parseInt(h, 16));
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

export function decodeItemId(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return null;
  const vals = [...code].map((c) => B64.indexOf(c));
  const bytes: number[] = [];
  for (let i = 0; i < vals.length; i += 4) {
    const [a, b, c, d] = [vals[i]!, vals[i + 1]!, vals[i + 2], vals[i + 3]];
    bytes.push((a << 2) | (b >> 4));
    if (c !== undefined) bytes.push(((b & 15) << 4) | (c >> 2));
    if (c !== undefined && d !== undefined) bytes.push(((c & 3) << 6) | d);
  }
  if (bytes.length !== 16) return null;
  const h = bytes.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function trackedLink(base: string, itemId: string, kind: LinkKind): string {
  const code = encodeItemId(itemId);
  if (!code) return "";
  return `${base.replace(/\/+$/, "")}/r/${code}${kind === "site" ? "s" : "w"}`;
}

/** "<22 chars>s" or "<22 chars>w" -> item id and kind. */
export function parseTrackedCode(path: string): { itemId: string; kind: LinkKind } | null {
  const m = /^([A-Za-z0-9_-]{22})([sw])$/.exec(path);
  if (!m) return null;
  const itemId = decodeItemId(m[1]!);
  return itemId ? { itemId, kind: m[2] === "s" ? "site" : "whatsapp" } : null;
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
