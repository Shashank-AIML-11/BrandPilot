/**
 * Poster composer. Server-only.
 *
 * The AI model supplies only a photo (no text). This file lays the photo out in a designed
 * template with sharp, correctly spelled headline text, the brand colours and the logo,
 * so posts look designed by a person instead of drawn by one model in one go.
 * If anything fails the caller keeps the plain photo, so generation never breaks.
 */
import { imageSize } from "@/lib/image-size";
import { protectTextZone, trimLogo } from "@/lib/photo-contrast.server";
import { POPPINS_400, POPPINS_600, POPPINS_800 } from "@/lib/poster-fonts";
import { POPPINS_400_TTF, POPPINS_600_TTF, POPPINS_800_TTF } from "@/lib/poster-fonts-ttf";

export interface PosterBrand {
  name: string;
  website: string;
  logo?: { bytes: Uint8Array; mime: string } | null;
  /** WhatsApp / contact number shown in the poster footer instead of the website when set. */
  whatsapp?: string;
  colors?: { primary?: string; secondary?: string; accent?: string } | null;
}

export interface PosterCopy {
  headline: string;
  points: string[]; // up to 3 short, concrete selling points
  subline: string; // fallback line when there are no points
  cta: string;
}

type Node = { type: string; props: Record<string, unknown> };
type Child = Node | string | null | false | undefined;

/** The embedded Poppins subset has no rupee sign (it drew an empty box), so poster text spells it "Rs."; quote marks wrapped around a phrase are dropped. */
function tidyText(t: string): string {
  return t.replace(/₹\s?/g, "Rs. ").replace(/(^|\s|•\s)['‘]([^'‘’]+)['’](?=\s|$|[.!?,:;])/g, "$1$2");
}

const h = (type: string, style: Record<string, unknown>, ...children: Child[]): Node => ({
  type,
  props: { style: { display: "flex", ...style }, children: children.filter(Boolean).map((c) => (typeof c === "string" ? tidyText(c) : c)) },
});
const img = (src: string, style: Record<string, unknown>, size?: { width: number; height: number }): Node => ({
  type: "img",
  props: size ? { src, width: size.width, height: size.height, style } : { src, style },
});

const HEX = /^#[0-9a-f]{6}$/i;
export function cleanColor(value: unknown, fallback: string): string {
  const v = String(value ?? "").trim();
  return HEX.test(v) ? v : fallback;
}
function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
const onColor = (bg: string) => (lum(bg) > 0.42 ? "#0f172a" : "#ffffff");

function mimeOf(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  return "image/png";
}
const dataUri = (bytes: Uint8Array, mime = mimeOf(bytes)) =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/**
 * On-image copy. The generator writes it into image_prompt as
 *   HEADLINE || FEATURE 1 || FEATURE 2 || FEATURE 3 || CTA
 * Older items (without that format) fall back to the title and summary.
 */
const WEAK_HEADLINE = /^(a day in|day in the life|inside\b|behind the scenes|meet\b|\d+ (?:wins|ways|tips|things|reasons)\b|how to win|our (?:team|story|mission)|how it works|why choose us|our services|quality you can trust|about us|welcome|checklist|tips|guide|benefits|features|overview|our process|learn more)\b/i;

/** The line shown at the foot of a poster: the WhatsApp number when the brand set one, else the website. */
export function contactLine(brand: { website?: string | null; whatsapp?: string | null }): string {
  const wa = String(brand.whatsapp ?? "").trim();
  if (wa) return `WhatsApp ${wa}`;
  return String(brand.website ?? "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");
}

/** True for template wording that must never appear on a poster ("POINT 1", "HEADLINE", "CTA with a bold HEADLINE", "short point"). */
export function isPlaceholderCopy(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (/^(?:point|pt|headline|cta|call to action|myth|fact|benefit|feature|tip|step)(?: \d+)?$/.test(t)) return true;
  return /\b(?:bold headline|short punchy|short point|feature point|\d+ short|max \d+ words|your headline|your cta|call to action here|lorem ipsum)\b/.test(t) || /^cta with\b/.test(t) || /^headline (?:here|text)\b/.test(t);
}

/** Closing button text when the writer gave none. Varies by post so the same button does not sit on every card. */
export function fallbackCta(brand: { website?: string | null; whatsapp?: string | null }, seed: string, host: string): string {
  const options = [
    "Save this for later",
    "Send this to a friend",
    "Follow for more tips",
    "Tap to learn more",
    brand.whatsapp?.trim() ? "Ask us on WhatsApp" : "",
    brand.whatsapp?.trim() ? "Get details on WhatsApp" : "",
    host ? `See more at ${host}` : "",
    "Comment your question",
    "Book your slot today",
  ].filter(Boolean);
  const h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 17);
  return options[h % options.length]!;
}

/** Error text for the design note: message, the first stack lines, memory use and Node version, so a crash on the server can be traced. */
export function describeError(e: unknown): string {
  const err = e instanceof Error ? e : new Error(String(e));
  const stack = (err.stack ?? "").split("\n").slice(1, 4).map((l) => l.trim().replace(/^at\s+/, "").slice(0, 70)).join(" | ");
  const mb = Math.round(process.memoryUsage().rss / 1e6);
  return `${err.message.slice(0, 120)} [rss ${mb}MB, node ${process.version}] ${stack}`;
}

export function posterCopyFor(
  item: { id?: string | null; title?: string | null; summary?: string | null; image_prompt?: string | null },
  brand: { website?: string | null; whatsapp?: string | null },
): PosterCopy {
  const host = contactLine(brand);
  const seedKey = String(item.id ?? item.title ?? "");
  const visit = fallbackCta(brand, seedKey, host);
  // The writer likes "Message us on WhatsApp"; it may stay on about one post in three so the button is not the same everywhere.
  const hashKey = [...seedKey].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 5);
  const varied = (cta: string) => (/whatsapp/i.test(cta) && hashKey % 3 !== 0 ? fallbackCta({ website: brand.website ?? "" }, seedKey, host) : cta);
  // The writer sometimes copies the template labels ("POINT 1:", "HEADLINE:", "CTA:") onto the poster. They are
  // instructions, not copy, so they are removed before the words are counted.
  const clip = (t: string, words: number) => {
    const out = t
      .replace(/[#*_"]/g, "")
      .trim()
      .replace(/^(?:point|pt|headline|cta|call to action|myth|fact)\s*\d*\s*[:.\-–)]\s*/i, "")
      // labels copied without any punctuation: "POINT 1 Update Your Profile", "CTA Start Growing Today"
      .replace(/^(?:(?:point|pt)\s*\d+|cta|call to action|headline)\s+(?=\S)/i, "")
      .replace(/\bCTA\b\s*/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, words)
      .join(" ");
    // The writer sometimes copies the template itself ("POINT 1", "CTA with a bold HEADLINE"): that is not copy.
    return isPlaceholderCopy(out) ? "" : out;
  };
  const rawCopy = String(item.image_prompt ?? "");
  // The writer sometimes separates the parts with a single "|" instead of "||".
  // It also puts the labels inline ("HEADLINE: Create Content Easily| POINT 1: 44 types monthly | POINT 2: ..."),
  // so a label that starts a part is a separator too.
  const labelled = rawCopy.replace(/\s*\|?\s*\b(?:point|pt|feature|benefit)\s*\d\s*[:.\-–)]\s*/gi, " || ").replace(/\s*\|?\s*\b(?:cta|call to action)\s*[:.\-–)]\s*/gi, " || ").replace(/\s*\|\s*\b(?:point|pt)\s*\d+\s+/gi, " || ").replace(/\s*\|\s*\b(?:cta|call to action)\s+/gi, " || ");
  const parts = (labelled.includes("||") ? labelled.split("||") : labelled.split(/\s\|\s|\|/)).map((p) => p.trim().replace(/[|]+$/g, "").trim()).filter(Boolean);
  const pointsOf = (list: string[]) => list.map((f) => clip(f, 6)).filter(Boolean);
  const candidate = parts.length >= 3 ? pointsOf(parts.slice(1, parts.length >= 5 ? -1 : undefined).slice(0, 3)) : [];
  // Only trust the structured copy when real points survived; otherwise use the post's own title and summary.
  if (parts.length >= 3 && candidate.length >= 2) {
    const cta = parts.length >= 5 ? parts[parts.length - 1]! : "";
    const points = candidate;
    // a label such as "Checklist" or "How it works" says nothing: the post's own title is the headline then
    const first = clip(parts[0]!, 8);
    const weak = first.split(/\s+/).filter(Boolean).length < 2 || WEAK_HEADLINE.test(first);
    // "How it works: Free plan for freelancers" keeps only the part after the label
    const unlabel = (h: string) => (WEAK_HEADLINE.test(h) && /[:–-]\s+\S/.test(h) ? h.replace(/^[^:–-]*[:–-]\s+/, "") : h);
    return {
      headline: unlabel(weak && String(item.title ?? "").trim() ? clip(String(item.title), 9) : first),
      points,
      subline: "",
      cta: varied(clip(cta, 5) || visit),
    };
  }
  const sentence = String(item.summary ?? "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
  return {
    headline: clip(String(item.title ?? ""), 9),
    points: [],
    subline: sentence.length > 118 ? `${sentence.slice(0, 115).replace(/\s+\S*$/, "")}…` : sentence,
    cta: varied(visit),
  };
}

function sizeFor(aspect: string): { w: number; h: number } {
  const m = /(\d+):(\d+)/.exec(aspect);
  const w = 1080;
  if (!m) return { w, h: w };
  return { w, h: Math.round((w * Number(m[2])) / Number(m[1])) };
}

/** Headline with the last two words in the accent colour. */
function headlineNode(text: string, size: number, color: string, accent: string, maxWidth: number): Node {
  const words = text.split(" ");
  const split = Math.max(words.length - 2, 1);
  const parts = words.map((w, i) =>
    h("div", { color: i >= split && words.length > 3 ? accent : color, marginRight: size * 0.28 }, w),
  );
  return h(
    "div",
    { flexWrap: "wrap", fontSize: size, fontWeight: 800, lineHeight: 1.08, letterSpacing: -1, maxWidth },
    ...parts,
  );
}

/** Checklist of feature lines. */
function pointsNode(points: string[], size: number, color: string, dot: string, maxWidth: number): Node | null {
  if (!points.length) return null;
  return h(
    "div",
    { flexDirection: "column", maxWidth },
    ...points.slice(0, 4).map((p) =>
      h(
        "div",
        { alignItems: "center", marginTop: size * 0.5 },
        h("div", { width: size * 0.72, height: size * 0.72, borderRadius: 9999, backgroundColor: dot, marginRight: size * 0.5, flexShrink: 0 }),
        h("div", { fontSize: size, fontWeight: 600, color, lineHeight: 1.25 }, p),
      ),
    ),
  );
}

function pill(text: string, bg: string, size: number): Node {
  return h(
    "div",
    {
      backgroundColor: bg,
      color: onColor(bg),
      fontSize: size,
      fontWeight: 600,
      padding: `${size * 0.55}px ${size * 1.4}px`,
      borderRadius: 999,
    },
    text,
  );
}

/** Logo (when uploaded) and the brand name, always both visible. */
function logoNode(brand: PosterBrand, height: number, textColor: string, chipBg?: string): Node {
  // A wide logo is already the brand's wordmark: show it larger and do not repeat the name beside it.
  const dims = brand.logo ? imageSize(brand.logo.bytes) : null;
  if (brand.logo && (!dims || dims.w / dims.h >= 2.2)) {
    const ratio = dims ? dims.w / dims.h : 4;
    const mh = Math.round(height * 1.5);
    const mw = Math.min(Math.round(mh * ratio), Math.round(height * 6.5));
    const mark = img(dataUri(brand.logo.bytes, brand.logo.mime), { width: mw, height: mh, objectFit: "contain" }, { width: mw, height: mh });
    if (!chipBg) return h("div", { alignItems: "center" }, mark);
    return h("div", { alignItems: "center", alignSelf: "flex-start", backgroundColor: chipBg, padding: `${height * 0.22}px ${height * 0.5}px`, borderRadius: 18 }, mark);
  }
  const name =h("div", { fontSize: brand.logo ? height * 0.5 : height * 0.78, fontWeight: 800, color: textColor, letterSpacing: -0.5, marginLeft: brand.logo ? height * 0.35 : 0 }, brand.name.slice(0, 22));
  const inner = h(
    "div",
    { alignItems: "center" },
    brand.logo ? (() => {
      const lh = Math.round(height * 1.7);
      const lw = dims ? Math.min(Math.round(lh * (dims.w / dims.h)), Math.round(height * 3.4)) : lh;
      return img(dataUri(brand.logo.bytes, brand.logo.mime), { width: lw, height: lh, objectFit: "contain" }, { width: lw, height: lh });
    })() : null,
    name,
  );
  if (!chipBg) return inner;
  return h("div", { alignItems: "center", alignSelf: "flex-start", backgroundColor: chipBg, padding: `${height * 0.22}px ${height * 0.5}px`, borderRadius: 18 }, inner);
}

const strip = (t: string, re: RegExp) => t.replace(re, "").trim();

/** Check mark drawn with borders (the font has no tick glyph). */
function tick(size: number, color: string): Node {
  return h("div", { width: size, height: size * 0.55, borderLeft: `${size * 0.16}px solid ${color}`, borderBottom: `${size * 0.16}px solid ${color}`, transform: "rotate(-45deg)", marginTop: -size * 0.12 });
}

function numberBadge(n: number, size: number, bg: string): Node {
  return h("div", { width: size, height: size, borderRadius: 9999, backgroundColor: bg, color: onColor(bg), alignItems: "center", justifyContent: "center", fontSize: size * 0.5, fontWeight: 800, flexShrink: 0 }, String(n));
}

/** The newer templates. Returns null for ids it does not draw (the caller then uses the classic ones). */
function buildTemplate(
  id: string,
  W: number,
  H: number,
  photo: string | null,
  copy: PosterCopy,
  brand: PosterBrand,
): Node | null {
  const primary = cleanColor(brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(brand.colors?.accent, "#f59e0b");
  const pad = 72;
  const inner = W - pad * 2;
  const root = { width: W, height: H, fontFamily: "Poppins", position: "relative", overflow: "hidden", flexDirection: "column" } as const;
  const pts = copy.points.length ? copy.points : copy.subline ? [copy.subline] : [];
  const web = contactLine(brand);
  const fade = (bg: string, a: number) =>
    photo ? img(photo, { position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover", opacity: a }) : h("div", { position: "absolute", top: 0, left: 0, width: W, height: H, backgroundColor: bg });

  switch (id) {
    case "quote_card": {
      const fg = "#ffffff";
      return h("div", { ...root, backgroundColor: secondary, padding: pad },
        photo ? img(photo, { position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover" }) : null,
        h("div", { position: "absolute", top: 0, left: 0, width: W, height: H, backgroundColor: secondary, opacity: photo ? 0.84 : 0 }),
        h("div", { position: "absolute", top: 0, left: 0, width: W, height: H, backgroundImage: `linear-gradient(160deg, ${primary}55, ${secondary}00)` }),
        logoNode(brand, 58, "#0f172a", "#ffffffee"),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          h("div", { fontSize: 300, fontWeight: 800, color: accent, lineHeight: 0.7, height: 150 }, "“"),
          h("div", { fontSize: copy.headline.length > 70 ? 62 : 76, fontWeight: 800, color: fg, lineHeight: 1.18, letterSpacing: -1, maxWidth: inner }, copy.headline),
          pts.length ? h("div", { marginTop: 44, fontSize: 30, fontWeight: 600, color: accent, maxWidth: inner }, pts.slice(0, 3).join("  ·  ")) : null),
        h("div", { justifyContent: "space-between", alignItems: "center" },
          pill(copy.cta, accent, 32),
          h("div", { fontSize: 28, fontWeight: 600, color: fg, opacity: 0.8 }, web)));
    }

    case "tips_list": {
      const rows = pts.slice(0, 3);
      return h("div", { ...root, backgroundColor: "#f8fafc", padding: pad },
        h("div", { position: "absolute", top: -W * 0.3, right: -W * 0.25, width: W * 0.8, height: W * 0.8, borderRadius: 9999, backgroundColor: primary, opacity: 0.1 }),
        logoNode(brand, 58, secondary),
        h("div", { marginTop: 40 }, headlineNode(copy.headline, 70, secondary, primary, inner)),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          ...rows.map((t, i) =>
            h("div", { alignItems: "center", backgroundColor: "#ffffff", borderRadius: 32, padding: 30, marginTop: 26, border: "2px solid #e2e8f0" },
              numberBadge(i + 1, 84, primary),
              h("div", { marginLeft: 30, fontSize: 40, fontWeight: 600, color: "#1e293b", lineHeight: 1.22, maxWidth: inner - 190 }, t)))),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, secondary, 32), h("div", { fontSize: 26, fontWeight: 600, color: "#64748b" }, web)));
    }

    case "stat_hero": {
      const fg = onColor(primary);
      const n = copy.headline.length;
      const size = n <= 4 ? 360 : n <= 7 ? 250 : n <= 11 ? 170 : 110;
      return h("div", { ...root, padding: pad, backgroundColor: primary },
        photo ? img(photo, { position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover", opacity: 0.2 }) : null,
        h("div", { position: "absolute", top: 0, left: 0, width: W, height: H, backgroundImage: `linear-gradient(180deg, ${primary}00, ${secondary}aa)` }),
        logoNode(brand, 58, fg),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          h("div", { fontSize: size, fontWeight: 800, color: fg, lineHeight: 1, letterSpacing: -6, flexWrap: "wrap", maxWidth: inner }, copy.headline),
          h("div", { width: 160, height: 14, backgroundColor: accent, borderRadius: 8, marginTop: 36 }),
          pointsNode(pts, 40, fg, accent, inner)),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: fg, opacity: 0.85 }, web)));
    }

    case "myth_fact": {
      const myth = strip(pts[0] ?? "", /^myth\s*[:\-]\s*/i);
      const fact = strip(pts[1] ?? "", /^fact\s*[:\-]\s*/i);
      const proof = pts[2] ?? "";
      if (!myth || !fact) return null;
      const card = (label: string, color: string, text: string, size: number, strike: boolean) =>
        h("div", { flexDirection: "column", backgroundColor: "#ffffff", borderRadius: 40, padding: 44, marginTop: 28, border: `6px solid ${color}` },
          h("div", { alignSelf: "flex-start", backgroundColor: color, color: "#ffffff", fontSize: 30, fontWeight: 800, padding: "8px 28px", borderRadius: 999, letterSpacing: 2 }, label),
          h("div", { marginTop: 24, fontSize: size, fontWeight: strike ? 600 : 800, color: strike ? "#64748b" : "#0f172a", lineHeight: 1.22, textDecoration: strike ? "line-through" : "none", maxWidth: inner - 90 }, text));
      return h("div", { ...root, backgroundColor: secondary, padding: pad },
        logoNode(brand, 56, "#0f172a", "#ffffffee"),
        h("div", { marginTop: 36, fontSize: 56, fontWeight: 800, color: "#ffffff", lineHeight: 1.1, maxWidth: inner }, copy.headline),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          card("MYTH", "#ef4444", myth, 42, true),
          card("FACT", "#22c55e", fact, 48, false),
          proof ? h("div", { marginTop: 26, fontSize: 32, fontWeight: 600, color: "#e2e8f0", maxWidth: inner }, proof) : null),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: "#ffffff", opacity: 0.8 }, web)));
    }

    case "checklist": {
      const fg = onColor(primary);
      return h("div", { ...root, backgroundColor: primary, padding: pad },
        logoNode(brand, 58, fg),
        h("div", { marginTop: 36 }, headlineNode(copy.headline, 72, fg, accent, inner)),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          h("div", { flexDirection: "column", backgroundColor: "#ffffff", borderRadius: 44, padding: 48 },
            ...pts.slice(0, 3).map((t, i) =>
              h("div", { alignItems: "center", marginTop: i === 0 ? 0 : 38 },
                h("div", { width: 76, height: 76, borderRadius: 22, backgroundColor: accent, alignItems: "center", justifyContent: "center", flexShrink: 0 }, tick(38, onColor(accent))),
                h("div", { marginLeft: 32, fontSize: 40, fontWeight: 600, color: "#0f172a", lineHeight: 1.22, maxWidth: inner - 230 }, t))))),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: fg, opacity: 0.85 }, web)));
    }

    case "split_photo": {
      if (!photo) return null;
      const fg = onColor(primary);
      const top = Math.round(H * 0.5);
      return h("div", { ...root, backgroundColor: primary },
        img(photo, { width: W, height: top, objectFit: "cover" }),
        h("div", { position: "absolute", top: pad * 0.7, left: pad }, logoNode(brand, 56, "#0f172a", "#ffffffee")),
        h("div", { width: W, height: 14, backgroundColor: accent }),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "space-between", padding: `${pad * 0.6}px ${pad}px ${pad}px ${pad}px` },
          h("div", { flexDirection: "column" },
            headlineNode(copy.headline, 66, fg, accent, inner),
            pointsNode(pts.slice(0, 3), 34, fg, accent, inner)),
          h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 30), h("div", { fontSize: 26, fontWeight: 600, color: fg, opacity: 0.85 }, web))));
    }

    case "offer_badge": {
      const fg = onColor(accent);
      return h("div", { ...root, backgroundColor: accent, padding: pad },
        photo ? img(photo, { position: "absolute", right: -W * 0.12, bottom: -W * 0.12, width: W * 0.5, height: W * 0.5, objectFit: "cover", borderRadius: 9999, border: `12px solid ${secondary}` }) : null,
        h("div", { justifyContent: "space-between", alignItems: "center" },
          logoNode(brand, 56, fg),
          h("div", { width: 190, height: 190, borderRadius: 9999, backgroundColor: secondary, color: onColor(secondary), alignItems: "center", justifyContent: "center", fontSize: 40, fontWeight: 800, letterSpacing: 2, transform: "rotate(12deg)" }, "OFFER")),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          h("div", { fontSize: copy.headline.length > 28 ? 84 : 104, fontWeight: 800, color: fg, lineHeight: 1.02, letterSpacing: -2, maxWidth: inner }, copy.headline),
          h("div", { flexDirection: "column", marginTop: 40, maxWidth: inner },
            ...pts.slice(0, 3).map((t) => h("div", { alignItems: "center", marginTop: 14, fontSize: 36, fontWeight: 600, color: fg }, h("div", { width: 18, height: 18, borderRadius: 9999, backgroundColor: fg, marginRight: 20, flexShrink: 0 }), t)))),
        h("div", { justifyContent: "flex-start" }, pill(copy.cta, secondary, 38)));
    }

    case "steps_path": {
      const rows = pts.slice(0, 3);
      return h("div", { ...root, backgroundColor: secondary, padding: pad },
        logoNode(brand, 56, "#0f172a", "#ffffffee"),
        h("div", { marginTop: 36 }, headlineNode(copy.headline, 70, "#ffffff", accent, inner)),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          ...rows.map((t, i) =>
            h("div", { flexDirection: "column" },
              h("div", { alignItems: "center" },
                numberBadge(i + 1, 96, accent),
                h("div", { marginLeft: 32, fontSize: 42, fontWeight: 600, color: "#ffffff", lineHeight: 1.22, maxWidth: inner - 150 }, t)),
              i < rows.length - 1 ? h("div", { width: 8, height: 54, backgroundColor: accent, opacity: 0.55, marginLeft: 44 }) : null))),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: "#ffffff", opacity: 0.8 }, web)));
    }

    case "polaroid": {
      if (!photo) return null;
      const frameW = Math.round(W * 0.74);
      const frameH = Math.round(Math.min(H * 0.6, frameW * 1.12));
      return h("div", { ...root, padding: pad, backgroundImage: `linear-gradient(150deg, ${primary}, ${secondary})` },
        logoNode(brand, 56, "#0f172a", "#ffffffee"),
        h("div", { flexGrow: 1, alignItems: "center", justifyContent: "center" },
          h("div", { flexDirection: "column", width: frameW, backgroundColor: "#ffffff", padding: 28, paddingBottom: 18, borderRadius: 14, transform: "rotate(-4deg)" },
            img(photo, { width: frameW - 56, height: frameH - 190, objectFit: "cover" }),
            h("div", { marginTop: 24, fontSize: 38, fontWeight: 800, color: "#0f172a", lineHeight: 1.2, paddingBottom: 14 }, copy.headline))),
        pts.length ? h("div", { flexWrap: "wrap", justifyContent: "center", marginBottom: 26 }, ...pts.slice(0, 3).map((t) => h("div", { margin: 8, backgroundColor: "#ffffff22", color: "#ffffff", fontSize: 30, fontWeight: 600, padding: "10px 26px", borderRadius: 999, border: "2px solid #ffffff66" }, t))) : null,
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: "#ffffff", opacity: 0.85 }, web)));
    }

    case "spotlight_chips": {
      if (!photo) return null;
      const phH = Math.round(H * 0.46);
      return h("div", { ...root, padding: pad, backgroundImage: `linear-gradient(180deg, ${secondary}, #000000)` },
        logoNode(brand, 56, "#0f172a", "#ffffffee"),
        h("div", { marginTop: 36, width: inner, height: phH, borderRadius: 48, overflow: "hidden", border: `8px solid ${accent}` },
          img(photo, { width: inner - 16, height: phH - 16, objectFit: "cover" })),
        h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
          headlineNode(copy.headline, 70, "#ffffff", accent, inner),
          h("div", { flexWrap: "wrap", marginTop: 26 }, ...pts.slice(0, 3).map((t) => h("div", { marginRight: 16, marginTop: 12, border: `3px solid ${accent}`, color: "#ffffff", fontSize: 30, fontWeight: 600, padding: "10px 28px", borderRadius: 999 }, t)))),
        h("div", { justifyContent: "space-between", alignItems: "center" }, pill(copy.cta, accent, 32), h("div", { fontSize: 26, fontWeight: 600, color: "#ffffff", opacity: 0.8 }, web)));
    }
  }
  return null;
}

/** Brand's own screenshot shown in a browser window, with headline, proof chips and the call to action. */
function screenFrame(W: number, H: number, photo: string, copy: PosterCopy, brand: PosterBrand): Node {
  const primary = cleanColor(brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(brand.colors?.accent, "#f59e0b");
  const pad = 64;
  const inner = W - pad * 2;
  const bar = 54;
  const winH = Math.round(Math.min(H * 0.42, inner * 0.68));
  const pts = copy.points.length ? copy.points : copy.subline ? [copy.subline] : [];
  const dot = (c: string) => h("div", { width: 16, height: 16, borderRadius: 9999, backgroundColor: c, marginRight: 10 });
  return h("div", { width: W, height: H, fontFamily: "Poppins", position: "relative", overflow: "hidden", flexDirection: "column", padding: pad, backgroundImage: `linear-gradient(160deg, ${primary}, ${secondary})` },
    h("div", { position: "absolute", top: -W * 0.3, right: -W * 0.25, width: W * 0.8, height: W * 0.8, borderRadius: 9999, backgroundColor: accent, opacity: 0.16 }),
    logoNode(brand, 60, "#0f172a", "#ffffffee"),
    h("div", { marginTop: 36, flexDirection: "column" }, headlineNode(copy.headline, 74, "#ffffff", accent, inner)),
    h("div", { marginTop: 40, width: inner, flexDirection: "column", borderRadius: 28, overflow: "hidden", backgroundColor: "#ffffff", border: `6px solid #ffffff`, boxShadow: "0 30px 60px rgba(0,0,0,0.45)" },
      h("div", { height: bar, width: inner - 12, backgroundColor: "#e2e8f0", alignItems: "center", paddingLeft: 22 }, dot("#f87171"), dot("#fbbf24"), dot("#34d399"),
        h("div", { marginLeft: 18, flexGrow: 1, height: 28, borderRadius: 14, backgroundColor: "#ffffff", marginRight: 22, alignItems: "center", paddingLeft: 16, fontSize: 16, color: "#64748b", fontWeight: 600 }, contactLine({ website: brand.website }))),
      img(photo, { width: inner - 12, height: winH - bar, objectFit: "cover", objectPosition: "top" })),
    pts.length ? h("div", { flexWrap: "wrap", marginTop: 34 }, ...pts.slice(0, 3).map((t) => h("div", { marginRight: 14, marginBottom: 14, backgroundColor: "#ffffff", color: "#0f172a", fontSize: 30, fontWeight: 600, padding: "10px 26px", borderRadius: 999 }, t))) : null,
    h("div", { position: "absolute", left: pad, bottom: pad, width: inner, justifyContent: "space-between", alignItems: "center" },
      pill(copy.cta, accent, 34),
      h("div", { fontSize: 26, fontWeight: 600, color: "#ffffff", opacity: 0.9 }, contactLine(brand))));
}

function build(
  variant: number,
  W: number,
  H: number,
  photo: string | null,
  copy: PosterCopy,
  brand: PosterBrand,
  template?: string | null,
  framed?: boolean,
): Node {
  if (framed && photo && template !== "type_only") return screenFrame(W, H, photo, copy, brand);
  if (template) {
    const designed = buildTemplate(template, W, H, photo, copy, brand);
    if (designed) return designed;
  }
  const primary = cleanColor(brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(brand.colors?.accent, "#f59e0b");
  const pad = 72;
  const root = { width: W, height: H, fontFamily: "Poppins", position: "relative", overflow: "hidden" } as const;

  // No photo available (or the type-only template was chosen): bold type-only poster.
  if (!photo || template === "type_only") {
    return h(
      "div",
      { ...root, flexDirection: "column", justifyContent: "space-between", padding: pad, backgroundImage: `linear-gradient(135deg, ${primary}, ${secondary})` },
      logoNode(brand, 64, "#0f172a", "#ffffffee"),
      h("div", { flexDirection: "column" },
        headlineNode(copy.headline, 104, "#ffffff", accent, W - pad * 2),
        copy.points.length
          ? pointsNode(copy.points, 44, "#ffffff", accent, W - pad * 2)
          : copy.subline ? h("div", { fontSize: 38, fontWeight: 400, color: "#ffffffdd", marginTop: 32, lineHeight: 1.4, maxWidth: W - pad * 2 }, copy.subline) : null),
      h("div", {}, pill(copy.cta, accent, 36)),
    );
  }

  const classic: Record<string, number> = { hero_gradient: 0, color_block: 1, circle_ring: 2 };
  const v = template && template in classic ? classic[template]! : variant % 3;

  // 1) Full-bleed photo, text on a gradient.
  if (v === 0) {
    return h(
      "div",
      { ...root },
      img(photo, { position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover" }),
      h("div", { position: "absolute", left: 0, bottom: 0, width: W, height: H * 0.78, backgroundImage: "linear-gradient(to top, rgba(8,12,24,0.96) 55%, rgba(8,12,24,0))" }),
      h("div", { position: "absolute", top: pad * 0.7, left: pad }, logoNode(brand, 60, "#0f172a", "#ffffffee")),
      h("div", { position: "absolute", left: pad, bottom: pad, width: W - pad * 2, flexDirection: "column" },
        h("div", { width: 96, height: 10, backgroundColor: accent, borderRadius: 6, marginBottom: 30 }),
        headlineNode(copy.headline, copy.points.length ? 78 : 92, "#ffffff", accent, W - pad * 2),
        copy.points.length
          ? pointsNode(copy.points, 40, "#ffffff", accent, W - pad * 2)
          : copy.subline ? h("div", { fontSize: 36, fontWeight: 400, color: "#ffffffe0", marginTop: 26, lineHeight: 1.4 }, copy.subline) : null,
        h("div", { marginTop: 40 }, pill(copy.cta, accent, 34))),
    );
  }

  // 2) Brand-colour block with a rounded photo card.
  if (v === 1) {
    const fg = onColor(primary);
    const cardH = Math.round(Math.max(H * 0.28, H - (copy.points.length ? 822 : 942)));
    return h(
      "div",
      { ...root, flexDirection: "column", backgroundColor: primary, padding: pad },
      h("div", { justifyContent: "space-between", alignItems: "center", width: W - pad * 2 },
        logoNode(brand, 58, fg, fg === "#ffffff" ? undefined : undefined)),
      h("div", { marginTop: 40, flexDirection: "column" },
        headlineNode(copy.headline, copy.points.length ? 68 : 78, fg, accent, W - pad * 2),
        copy.points.length
          ? pointsNode(copy.points.slice(0, 3), 38, fg, accent, W - pad * 2)
          : copy.subline ? h("div", { fontSize: 32, fontWeight: 400, color: fg, opacity: 0.9, marginTop: 20, lineHeight: 1.4, maxHeight: 92, overflow: "hidden" }, copy.subline) : null),
      h("div", { position: "absolute", left: pad, bottom: pad + 110, width: W - pad * 2, height: cardH, borderRadius: 40, overflow: "hidden" },
        img(photo, { width: W - pad * 2, height: cardH, objectFit: "cover" })),
      h("div", { position: "absolute", left: pad, bottom: pad, width: W - pad * 2, justifyContent: "space-between", alignItems: "center" },
        pill(copy.cta, accent, 32),
        h("div", { fontSize: 28, fontWeight: 600, color: fg, opacity: 0.85 }, contactLine(brand))),
    );
  }

  // 3) Light poster: copy on the left, photo in a ringed circle (agency-ad look).
  const circle = Math.round(W * (copy.points.length ? 0.66 : 0.78));
  return h(
    "div",
    { ...root, backgroundColor: "#f8fafc", flexDirection: "column", padding: pad },
    h("div", { position: "absolute", top: -W * 0.25, right: -W * 0.2, width: W * 0.75, height: W * 0.75, borderRadius: 9999, backgroundColor: primary, opacity: 0.12 }),
    h("div", { width: W - pad * 2, justifyContent: "space-between", alignItems: "center" }, logoNode(brand, 60, secondary)),
    h("div", { marginTop: 44, flexDirection: "column" },
      headlineNode(copy.headline, copy.points.length ? 74 : 94, secondary, primary, W - pad * 2),
      copy.points.length
        ? pointsNode(copy.points, 36, "#334155", primary, W * 0.58)
        : copy.subline ? h("div", { fontSize: 34, fontWeight: 400, color: "#475569", marginTop: 22, lineHeight: 1.4, maxWidth: W - pad * 2 - 40 }, copy.subline) : null),
    h("div", { position: "absolute", right: -circle * 0.12, bottom: -circle * 0.18, width: circle, height: circle, borderRadius: 9999, backgroundColor: primary, alignItems: "center", justifyContent: "center" },
      h("div", { width: circle - 36, height: circle - 36, borderRadius: 9999, overflow: "hidden" },
        img(photo, { width: circle - 36, height: circle - 36, objectFit: "cover" }))),
    h("div", { position: "absolute", left: pad, bottom: pad }, pill(copy.cta, secondary, 32)),
  );
}

export async function composePoster(opts: {
  photo: Uint8Array | null;
  copy: PosterCopy;
  brand: PosterBrand;
  aspect: string;
  seed: string;
  /** Template id from the variety planner; unset keeps the classic hash-picked layout. */
  template?: string | null;
  /** The photo is one of the brand's own screenshots: show it in a browser frame instead of cropping it. */
  framed?: boolean;
  /** Called when the layout engine failed and the basic poster was drawn instead. */
  onFallback?: (error: unknown, recovered?: boolean) => void;
}): Promise<Uint8Array> {
  const { w, h: hh } = sizeFor(opts.aspect);
  const font = (b64: string, weight: 400 | 600 | 800) => ({
    name: "Poppins",
    data: Buffer.from(b64, "base64"),
    weight,
    style: "normal" as const,
  });
  const fonts = [font(POPPINS_400, 400), font(POPPINS_600, 600), font(POPPINS_800, 800)];
  // Logo: crop dead margins so the wordmark fills its space. Photo: when the headline sits straight on it, darken the
  // part behind the text as much as this particular photo needs (a white TV or a light wall needs a heavy shade).
  const brandPrepared: PosterBrand = opts.brand.logo ? { ...opts.brand, logo: { ...opts.brand.logo, bytes: trimLogo(opts.brand.logo.bytes) } } : opts.brand;
  const fullBleed = !opts.framed && (!opts.template || opts.template === "hero_gradient");
  const photoPrepared = opts.photo && fullBleed ? await protectTextZone(opts.photo, w, hh) : opts.photo;
  const draw = (withLogo: boolean, withPhoto: boolean) =>
    renderPng(
      build(hash(opts.seed), w, hh, withPhoto && photoPrepared ? dataUri(photoPrepared) : null, opts.copy, withLogo ? brandPrepared : { ...brandPrepared, logo: null }, opts.template, opts.framed),
      w, hh, fonts,
    );
  try {
    return await draw(true, true);
  } catch (error) {
    console.error("[poster] layout engine failed, retrying without the logo, then without the photo", error);
    // Find what the layout engine chokes on: retry without the logo, then without the photo too.
    for (const [withLogo, withPhoto, label] of [[false, true, "no logo"], [true, false, "no photo"], [false, false, "no logo, no photo"]] as const) {
      if ((!withLogo && !opts.brand.logo) || (!withPhoto && !opts.photo)) continue;
      try {
        const out = await draw(withLogo, withPhoto);
        opts.onFallback?.(new Error(`retry worked (${label}); first failure: ${describeError(error)}`), true);
        return out;
      } catch { /* try the next variant */ }
    }
    // The layout engine failed on this server. Draw a simpler poster with no layout engine at all
    // (text as outlines), so a post is never left without its headline.
    console.error("[poster] layout engine failed in every variant, drawing the basic poster");
    opts.onFallback?.(new Error(describeError(error)));
    return composePosterBasic(opts);
  }
}

/** Basic poster: photo, dark fade, logo and brand name, headline, supporting line and call to action. No layout engine. */
export async function composePosterBasic(opts: { photo: Uint8Array | null; copy: PosterCopy; brand: PosterBrand; aspect: string }): Promise<Uint8Array> {
  const { w, h: hh } = sizeFor(opts.aspect);
  const { Resvg } = await import("@resvg/resvg-js");
  const f = await loadTtfFonts();
  const primary = cleanColor(opts.brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(opts.brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(opts.brand.colors?.accent, "#f59e0b");
  const pad = Math.round(w * 0.07);
  const inner = w - pad * 2;
  const tall = hh / w;
  const hSize = Math.round(w * (tall > 1.5 ? 0.092 : 0.085));
  const text = (font: OtFont, t: string, x: number, y: number, size: number, fill: string, opacity = 1) =>
    `<path d="${font.getPath(tidyText(t), x, y, size).toPathData(2)}" fill="${fill}" fill-opacity="${opacity}"/>`;
  const clean =(t: string) => t.replace(/[#*_"]/g, "").replace(/[^\u0000-\u024F\u2010-\u2027\u20B9]/g, "").trim();
  const head = wrapByWidth(f[800], clean(opts.copy.headline).toUpperCase() === clean(opts.copy.headline) ? clean(opts.copy.headline) : clean(opts.copy.headline), hSize, inner).slice(0, 4);
  const supportSrc = (opts.copy.points.length ? opts.copy.points.slice(0, 3).map((p) => `• ${clean(p)}`) : [clean(opts.copy.subline)]).filter(Boolean);
  const subSize = Math.round(w * 0.04);
  const cta = clean(opts.copy.cta).slice(0, 28);
  const ctaSize = Math.round(w * 0.04);
  const ctaH = Math.round(ctaSize * 2.1);
  const ctaW = cta ? Math.min(inner, Math.round(f[800].getAdvanceWidth(cta, ctaSize) + ctaSize * 2)) : 0;
  const lineGap = hSize * 1.18;
  // Wrap the supporting lines first so the block height counts every wrapped line (otherwise the button falls off the bottom).
  const supportLines = supportSrc.flatMap((l) => wrapByWidth(f[400], l, subSize, inner).slice(0, 2)).slice(0, 5);
  const blockH = head.length * lineGap + (supportLines.length ? 24 + supportLines.length * subSize * 1.5 : 0) + (cta ? 12 + ctaH : 0) + 40;
  const bottom = hh - pad;
  let y = bottom - blockH + hSize;
  const parts: string[] = [`<rect x="${pad}" y="${y - hSize - 30}" width="${Math.round(w * 0.12)}" height="10" rx="5" fill="${accent}"/>`];
  head.forEach((l, i) => {
    parts.push(text(f[800], l, pad, y, hSize, i >= head.length - 1 && head.length > 1 ? accent : "#ffffff"));
    y += lineGap;
  });
  y += 24 - (lineGap - hSize);
  supportLines.forEach((ln) => {
    parts.push(text(f[400], ln, pad, y, subSize, "#ffffff", 0.95));
    y += subSize * 1.5;
  });
  if (cta) {
    y += 12;
    parts.push(`<rect x="${pad}" y="${y}" rx="${ctaH / 2}" width="${ctaW}" height="${ctaH}" fill="${accent}"/>${text(f[800], cta, pad + ctaSize, y + ctaH / 2 + ctaSize * 0.36, ctaSize, onColor(accent))}`);
  }
  // Logo: crop dead margins and show it big as the brand's wordmark. The brand name is only written out when there is no logo.
  let logoSvg = "";
  let nameSvg = "";
  if (opts.brand.logo && opts.brand.logo.mime !== "image/svg+xml") {
    const lb = trimLogo(opts.brand.logo.bytes);
    const dims = imageSize(lb);
    const ratio = dims ? Math.max(0.5, dims.w / dims.h) : 3;
    const lh = Math.round(w * 0.11);
    const lw = Math.min(Math.round(lh * ratio), Math.round(inner * 0.62));
    const lhFit = Math.round(lw / ratio);
    logoSvg = `<image x="${pad}" y="${pad}" height="${lhFit}" width="${lw}" preserveAspectRatio="xMinYMid meet" href="${dataUri(lb, opts.brand.logo.mime)}"/>`;
  } else {
    nameSvg = text(f[800], opts.brand.name.slice(0, 24), pad, pad + 56, 52, "#ffffff");
  }
  // Darken the photo behind the text by what this particular photo needs.
  let photoBytes = opts.photo;
  if (photoBytes) {
    try { photoBytes = await protectTextZone(photoBytes, w, hh); } catch { /* keep the plain photo */ }
  }
  const bg = photoBytes
    ? `<image x="0" y="0" width="${w}" height="${hh}" preserveAspectRatio="xMidYMid slice" href="${dataUri(photoBytes)}"/>`
    : `<rect width="${w}" height="${hh}" fill="url(#bgd)"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}" viewBox="0 0 ${w} ${hh}"><defs><linearGradient id="bgd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${primary}"/><stop offset="1" stop-color="${secondary}"/></linearGradient><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.35" stop-color="#050816" stop-opacity="0"/><stop offset="1" stop-color="#050816" stop-opacity="0.88"/></linearGradient><linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050816" stop-opacity="0.55"/><stop offset="0.18" stop-color="#050816" stop-opacity="0"/></linearGradient></defs>${bg}<rect width="${w}" height="${hh}" fill="url(#fade)"/><rect width="${w}" height="${hh}" fill="url(#top)"/>${logoSvg}${nameSvg}${parts.join("")}</svg>`;
  // Text is drawn as outlines, so no system fonts are needed (scanning them is slow on a cold start).
  return new Resvg(svg, { fitTo: { mode: "width", value: w }, font: { loadSystemFonts: false } }).render().asPng();
}

type SatoriFont = { name: string; data: Buffer; weight: 400 | 600 | 800; style: "normal" };
let renderChain: Promise<unknown> = Promise.resolve();

/**
 * Draws a layout tree to PNG. The stock satori entry uses a wasm layout engine that aborts with
 * "Aborted()" on Vercel's servers, so every render gets a fresh pure-JS engine (the same fix the
 * carousel slides use) and renders run one at a time.
 */
function renderPng(tree: Node, w: number, hgt: number, fonts: SatoriFont[]): Promise<Uint8Array> {
  const run = async () => {
    const satoriMod = await import("satori/wasm");
    // A fresh engine for every render, on purpose: the pure-JS layout engine aborts ("Aborted()") when it is reused.
    const initYoga = (await import("yoga-wasm-web/asm")).default;
    satoriMod.init(initYoga() as never);
    const svg = await satoriMod.default(tree as never, { width: w, height: hgt, fonts });
    const { Resvg } = await import("@resvg/resvg-js");
    return new Resvg(svg, { fitTo: { mode: "width", value: w } }).render().asPng();
  };
  const next = renderChain.then(run, run);
  renderChain = next.catch(() => undefined);
  return next;
}


/**
 * Transparent overlays for videos: a "hook" (logo + big headline) shown first, then a
 * "card" (feature checklist + call to action) for the rest of the clip.
 */
export async function composeVideoOverlays(opts: {
  copy: PosterCopy;
  brand: PosterBrand;
}): Promise<{ hook: Uint8Array; card: Uint8Array; width: number; height: number }> {
  const W = 1080;
  const H = 1920;
  const { copy } = opts;
  const brand: PosterBrand = opts.brand.logo ? { ...opts.brand, logo: { ...opts.brand.logo, bytes: trimLogo(opts.brand.logo.bytes) } } : opts.brand;
  const primary = cleanColor(brand.colors?.primary, "#4f46e5");
  const accent = cleanColor(brand.colors?.accent, "#f59e0b");
  const pad = 72;
  const base = { width: W, height: H, fontFamily: "Poppins", position: "relative" } as const;

  const hook = h(
    "div",
    { ...base },
    h("div", { position: "absolute", top: 120, left: pad }, logoNode(brand, 64, "#0f172a", "#ffffffee")),
    h("div", { position: "absolute", left: pad, right: pad, bottom: 420, flexDirection: "column", backgroundColor: "rgba(8,12,24,0.72)", borderRadius: 36, padding: 48 },
      h("div", { width: 96, height: 10, backgroundColor: accent, borderRadius: 6, marginBottom: 28 }),
      headlineNode(copy.headline, 84, "#ffffff", accent, W - pad * 2 - 96)),
  );

  const card = h(
    "div",
    { ...base },
    h("div", { position: "absolute", top: 120, left: pad }, logoNode(brand, 64, "#0f172a", "#ffffffee")),
    h("div", { position: "absolute", left: pad, right: pad, bottom: 300, flexDirection: "column", backgroundColor: "rgba(8,12,24,0.80)", borderRadius: 36, padding: 48 },
      h("div", { fontSize: 46, fontWeight: 800, color: "#ffffff", marginBottom: 6 }, brand.name.slice(0, 30)),
      pointsNode(copy.points.length ? copy.points : [copy.subline].filter(Boolean), 38, "#ffffff", accent, W - pad * 2 - 96),
      h("div", { marginTop: 40 }, pill(copy.cta, primary === accent ? "#ffffff" : accent, 36))),
  );

  const fonts = [
    { name: "Poppins", data: Buffer.from(POPPINS_400, "base64"), weight: 400 as const, style: "normal" as const },
    { name: "Poppins", data: Buffer.from(POPPINS_600, "base64"), weight: 600 as const, style: "normal" as const },
    { name: "Poppins", data: Buffer.from(POPPINS_800, "base64"), weight: 800 as const, style: "normal" as const },
  ];
  const render = (tree: Node) => renderPng(tree, W, H, fonts);
  return { hook: await render(hook), card: await render(card), width: W, height: H };
}

/* ---------------------------------------------------------------------------------------------
 * Carousel slides, drawn by the app (exact text, brand colours, one consistent look per carousel)
 * instead of one AI image per slide. Only the cover may carry a photo.
 * ------------------------------------------------------------------------------------------- */

export type CarouselStyle = "light" | "bold" | "dark";
export const CAROUSEL_STYLES: CarouselStyle[] = ["light", "bold", "dark"];

function chevron(size: number, color: string): Node {
  return h("div", { width: size, height: size, borderTop: `${size * 0.22}px solid ${color}`, borderRight: `${size * 0.22}px solid ${color}`, transform: "rotate(45deg)" });
}

function dots(total: number, current: number, on: string, off: string): Node {
  return h("div", { alignItems: "center" },
    ...Array.from({ length: Math.min(total, 8) }, (_, i) =>
      h("div", { width: i === current ? 46 : 16, height: 16, borderRadius: 9999, backgroundColor: i === current ? on : off, marginRight: 12 })));
}

function buildSlide(
  slide: { headline: string; subtext: string },
  index: number,
  total: number,
  W: number,
  H: number,
  photo: string | null,
  brand: PosterBrand,
  style: CarouselStyle,
): Node {
  const primary = cleanColor(brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(brand.colors?.accent, "#f59e0b");
  const pad = 80;
  const inner = W - pad * 2;
  const web = contactLine(brand);
  const isCover = index === 0;
  const isLast = total > 1 && index === total - 1;

  const bg = style === "light" ? "#f8fafc" : style === "bold" ? primary : secondary;
  const fg = style === "light" ? secondary : onColor(bg);
  const sub = style === "light" ? "#475569" : fg;
  const hi = style === "light" ? primary : accent;
  const dotOn = style === "light" ? primary : accent;
  const dotOff = style === "light" ? "#cbd5e1" : "#ffffff44";
  const root = { width: W, height: H, fontFamily: "Poppins", position: "relative", overflow: "hidden", flexDirection: "column", padding: pad, backgroundColor: bg, ...(style === "light" ? {} : { backgroundImage: `linear-gradient(155deg, ${bg} 0%, ${style === "bold" ? secondary : primary} 140%)` }) } as const;

  const head = (size: number) => headlineNode(slide.headline, size, fg, hi, inner);
  const subline = (size: number) =>
    slide.subtext ? h("div", { fontSize: size, fontWeight: 400, color: sub, opacity: style === "light" ? 1 : 0.92, lineHeight: 1.4, marginTop: 30, maxWidth: inner }, slide.subtext) : null;
  const decor = h("div", { position: "absolute", top: -W * 0.28, right: -W * 0.22, width: W * 0.8, height: W * 0.8, borderRadius: 9999, backgroundColor: hi, opacity: style === "light" ? 0.1 : 0.16 });
  const topRow = h("div", { justifyContent: "space-between", alignItems: "center", width: inner },
    logoNode(brand, 58, fg, style === "light" ? undefined : undefined),
    h("div", { fontSize: 32, fontWeight: 600, color: hi }, `${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`));
  const bottomRow = h("div", { justifyContent: "space-between", alignItems: "center", width: inner },
    dots(total, index, dotOn, dotOff),
    isLast ? null : h("div", { alignItems: "center" }, h("div", { fontSize: 30, fontWeight: 600, color: fg, marginRight: 22, opacity: 0.85 }, "Swipe"), chevron(26, hi)));

  if (isCover) {
    return h("div", { ...root }, decor, topRow,
      photo ? h("div", { marginTop: 44, width: inner, height: Math.round(H * 0.36), borderRadius: 44, overflow: "hidden" }, img(photo, { width: inner, height: Math.round(H * 0.36), objectFit: "cover" })) : null,
      h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
        head(photo ? 78 : 100), subline(photo ? 32 : 38)),
      bottomRow);
  }

  if (isLast) {
    return h("div", { ...root }, decor, topRow,
      h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center" },
        head(84), subline(38),
        h("div", { marginTop: 54 }, pill(web ? `Visit ${web}` : "Get started", hi, 40))),
      bottomRow);
  }

  // Middle slides rotate through three looks so a carousel does not read as one repeated card.
  const num = String(index + 1).padStart(2, "0");
  const variant = (index - 1) % 3;
  const hsize = slide.headline.length > 46 ? 66 : 80;
  if (variant === 0) {
    // giant ghost number behind the headline
    return h("div", { ...root }, decor, topRow,
      h("div", { position: "absolute", left: pad - 10, top: H * 0.2, fontSize: 560, fontWeight: 800, color: hi, opacity: style === "light" ? 0.12 : 0.2, lineHeight: 1 }, num),
      h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "flex-end", paddingBottom: 40 },
        head(hsize + 8), subline(38)),
      bottomRow);
  }
  if (variant === 1) {
    // colour block on top carrying the number, text below
    const blockBg = style === "light" ? primary : accent;
    return h("div", { ...root, padding: 0 },
      h("div", { width: W, height: Math.round(H * 0.4), backgroundColor: blockBg, padding: pad, flexDirection: "column", justifyContent: "space-between" },
        h("div", { width: inner, justifyContent: "space-between", alignItems: "center" }, logoNode(brand, 58, onColor(blockBg)), h("div", { fontSize: 32, fontWeight: 600, color: onColor(blockBg) }, `${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`)),
        h("div", { fontSize: 230, fontWeight: 800, color: onColor(blockBg), lineHeight: 0.9 }, num)),
      h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center", padding: `0 ${pad}px` },
        head(hsize), subline(38)),
      h("div", { padding: `0 ${pad}px ${pad * 0.7}px` }, bottomRow));
  }
  // centred statement with a ringed number
  return h("div", { ...root }, decor, topRow,
    h("div", { flexGrow: 1, flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center" },
      h("div", { width: 150, height: 150, borderRadius: 9999, border: `10px solid ${hi}`, alignItems: "center", justifyContent: "center", marginBottom: 48, fontSize: 64, fontWeight: 800, color: hi }, num),
      head(hsize), subline(38)),
    bottomRow);
}

const FONT_CACHE = new Map<string, Buffer>();
let satoriChain: Promise<unknown> = Promise.resolve();

/** Layout runs one at a time: satori's wasm layout engine can abort when several run together. */
export function composeCarouselSlide(opts: Parameters<typeof composeCarouselSlideOnce>[0]): Promise<Uint8Array> {
  const run = async () => {
    try {
      return await composeCarouselSlideOnce(opts);
    } catch (first) {
      console.error("[carousel] slide layout failed, drawing the simple fallback", first, JSON.stringify({
        slide: opts.slide, index: opts.index, total: opts.total, style: opts.style, hasPhoto: !!opts.photo,
        brand: { name: opts.brand.name, website: opts.brand.website, whatsapp: opts.brand.whatsapp ?? "", colors: opts.brand.colors, logo: opts.brand.logo ? { mime: opts.brand.logo.mime, bytes: opts.brand.logo.bytes.length } : null },
      }));
      return composeCarouselSlideFallback(opts);
    }
  };
  const next = satoriChain.then(run, run);
  satoriChain = next.catch(() => undefined);
  return next;
}

async function composeCarouselSlideOnce(opts: {
  slide: { headline: string; subtext: string };
  index: number;
  total: number;
  brand: PosterBrand;
  photo: Uint8Array | null;
  style: CarouselStyle;
  aspect?: string;
}): Promise<Uint8Array> {
  const { w, h: hh } = sizeFor(opts.aspect ?? "4:5");
  // Each slide gets its own fresh pure-JS layout engine. The shared wasm one can run out of
  // memory on a warm server and then fails every later call with "Aborted()".
  const satoriMod = await import("satori/wasm");
  const initYoga = (await import("yoga-wasm-web/asm")).default;
  satoriMod.init(initYoga() as never);
  const satori = satoriMod.default;
  const { Resvg } = await import("@resvg/resvg-js");
  const font = (b64: string, weight: 400 | 600 | 800) => {
    let data = FONT_CACHE.get(b64);
    if (!data) FONT_CACHE.set(b64, (data = Buffer.from(b64, "base64")));
    return { name: "Poppins", data, weight, style: "normal" as const };
  };
  const clip = (t: string, words: number) => t.replace(/[#*_"]/g, "").trim().split(/\s+/).slice(0, words).join(" ");
  const tree = buildSlide(
    { headline: clip(opts.slide.headline, 12), subtext: clip(opts.slide.subtext, 28) },
    opts.index,
    opts.total,
    w,
    hh,
    opts.photo ? dataUri(opts.photo) : null,
    opts.brand.logo ? { ...opts.brand, logo: { ...opts.brand.logo, bytes: trimLogo(opts.brand.logo.bytes) } } : opts.brand,
    opts.style,
  );
  const svg = await satori(tree as never, { width: w, height: hh, fonts: [font(POPPINS_400, 400), font(POPPINS_600, 600), font(POPPINS_800, 800)] });
  return new Resvg(svg, { fitTo: { mode: "width", value: w } }).render().asPng();
}


const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type OtFont = { getAdvanceWidth(text: string, size: number): number; getPath(text: string, x: number, y: number, size: number): { toPathData(digits?: number): string } };
let ttfFonts: { 400: OtFont; 600: OtFont; 800: OtFont } | null = null;

async function loadTtfFonts() {
  if (ttfFonts) return ttfFonts;
  // @ts-expect-error no bundled types for this transitive dependency of satori
  const ot = await import("@shuding/opentype.js");
  const parse = (ot.parse ?? ot.default?.parse) as (b: ArrayBuffer) => OtFont;
  const load = (b64: string) => {
    const buf = Buffer.from(b64, "base64");
    return parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  };
  ttfFonts = { 400: load(POPPINS_400_TTF), 600: load(POPPINS_600_TTF), 800: load(POPPINS_800_TTF) };
  return ttfFonts;
}

function wrapByWidth(font: OtFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && font.getAdvanceWidth(next, size) > maxWidth) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 6);
}

/** Plain SVG slide used only if the normal layout fails, so a slide is never left blank.
 *  Text is drawn as outlines (no system fonts needed) and no layout engine is used. */
async function composeCarouselSlideFallback(opts: Parameters<typeof composeCarouselSlideOnce>[0]): Promise<Uint8Array> {
  const { w, h: hh } = sizeFor(opts.aspect ?? "4:5");
  const { Resvg } = await import("@resvg/resvg-js");
  const f = await loadTtfFonts();
  const primary = cleanColor(opts.brand.colors?.primary, "#4f46e5");
  const secondary = cleanColor(opts.brand.colors?.secondary, "#0f172a");
  const accent = cleanColor(opts.brand.colors?.accent, "#f59e0b");
  const light = opts.style === "light";
  const bg = light ? "#f8fafc" : opts.style === "bold" ? primary : secondary;
  const fg = light ? secondary : onColor(bg);
  const hi = light ? primary : accent;
  const pad = 80;
  const inner = w - pad * 2;
  const isLast = opts.total > 1 && opts.index === opts.total - 1;
  const hSize = opts.index === 0 ? 100 : 84;
  const text = (font: OtFont, raw: string, x: number, y: number, size: number, fill: string, opacity = 1, anchor: "start" | "end" = "start") => {
    const t = tidyText(raw);
    const width = font.getAdvanceWidth(t, size);
    const px = anchor === "end" ? x - width : x;
    return `<path d="${font.getPath(t, px, y, size).toPathData(2)}" fill="${fill}" fill-opacity="${opacity}"/>`;
  };
  const head = wrapByWidth(f[800], opts.slide.headline.replace(/[#*_"]/g, ""), hSize, inner);
  const sub = wrapByWidth(f[400], opts.slide.subtext.replace(/[#*_"]/g, ""), 38, inner);
  const blockH = head.length * hSize * 1.2 + (sub.length ? 40 + sub.length * 38 * 1.4 : 0);
  let y = Math.max(260, (hh - blockH) / 2 + hSize);
  const parts: string[] = [];
  head.forEach((l) => { parts.push(text(f[800], l, pad, y, hSize, fg)); y += hSize * 1.2; });
  y += 30;
  sub.forEach((l) => { parts.push(text(f[400], l, pad, y, 38, fg, 0.9)); y += 38 * 1.4; });
  if (isLast) {
    const web = contactLine(opts.brand);
    const label = web ? `Visit ${web}` : "Get started";
    const bw = Math.min(inner, f[800].getAdvanceWidth(label, 36) + 90);
    y += 40;
    parts.push(`<rect x="${pad}" y="${y}" rx="40" width="${bw}" height="80" fill="${hi}"/>${text(f[800], label, pad + 45, y + 54, 36, onColor(hi))}`);
  }
  const dots = Array.from({ length: Math.min(opts.total, 8) }, (_, i) => `<rect x="${pad + i * 28 + (i > opts.index ? 30 : 0)}" y="${hh - pad - 16}" rx="8" width="${i === opts.index ? 46 : 16}" height="16" fill="${i === opts.index ? hi : light ? "#cbd5e1" : "#ffffff55"}"/>`).join("");
  let nameX = pad;
  let logoSvg = "";
  if (opts.brand.logo && opts.brand.logo.mime !== "image/svg+xml") {
    logoSvg = `<image x="${pad}" y="${pad}" height="58" width="58" preserveAspectRatio="xMinYMid meet" href="${dataUri(opts.brand.logo.bytes, opts.brand.logo.mime)}"/>`;
    nameX = pad + 74;
  }
  const counter = `${String(opts.index + 1).padStart(2, "0")} / ${String(opts.total).padStart(2, "0")}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}" viewBox="0 0 ${w} ${hh}"><rect width="${w}" height="${hh}" fill="${bg}"/><circle cx="${w * 0.9}" cy="${w * 0.12}" r="${w * 0.4}" fill="${hi}" fill-opacity="0.14"/>${logoSvg}${text(f[800], opts.brand.name.slice(0, 22), nameX, pad + 44, 36, fg)}${text(f[600], counter, w - pad, pad + 44, 32, hi, 1, "end")}${parts.join("")}${dots}</svg>`;
  return new Resvg(svg, { fitTo: { mode: "width", value: w } }).render().asPng();
}
