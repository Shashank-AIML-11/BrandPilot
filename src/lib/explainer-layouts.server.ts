/**
 * Explainer Pro — the scene layout library.
 *
 * Each layout draws ONE scene as an HTML page (720 wide) that Shotstack renders as a still layer.
 * The AI script writer picks a layout per scene and fills in plain text fields; this file turns
 * those fields into a designed screen. It is brand-neutral: colours come from the brand profile,
 * text from the AI, icons from the small set below. No layout invents facts — it only shows what
 * the script gives it.
 *
 * Layers: layouts that show a photo / illustration (`image`) are drawn with a transparent
 * background so the picture can sit underneath; every other layout paints its own background
 * (light dotted, dark, or gradient).
 */

import { FONT_CSS } from "@/lib/explainer-font.server";

export const W = 720;

export interface Item {
  t: string; // title
  d: string; // description
  i: string; // icon name
}
export interface Stat {
  v: string;
  l: string;
}
export interface SceneFields {
  layout: string;
  voice: string;
  title: string;
  sub: string;
  items: Item[];
  stats: Stat[];
  a: string[];
  b: string[];
  img: string;
  /** Optional button text for the closing scene (e.g. "Comment GROW"). */
  btn?: string;
  /** Roman-script (Hinglish) version of a Hindi voice line: shown as the on-screen caption. */
  say?: string;
  /** Real length of this scene's voice line in seconds (from the voice file); captions are timed to it. */
  dur?: number;
  /** The reel look chosen for this brand and item (set by prepareScenes). */
  look?: string;
}

export interface Theme {
  primary: string;
  secondary: string;
  accent: string;
  onAccent: string; // readable text colour on top of accent
  onPrimary: string;
  brand: string;
  website: string;
  cta: string;
  hasLogo: boolean;
  H: number;
  /** false = rely on the system font (Arial); keeps the render request small */
  embedFont?: boolean;
  /** The reel's overall look. Chosen per reel so two reels of one brand do not look alike. Default "light". */
  look?: import("@/lib/reel-looks").Look;
}

export type { Look } from "@/lib/reel-looks";
export { LOOKS, pickLook } from "@/lib/reel-looks";

/** Background for a scene under the given look, or null to keep the light dotted page. */
export function lookBackground(look: import("@/lib/reel-looks").Look | undefined, T: { primary: string; secondary: string; accent: string }): string | null {
  switch (look) {
    case "ink":
      return `radial-gradient(circle at 85% 8%, ${T.accent}55 0, transparent 38%), radial-gradient(circle at 5% 95%, ${T.primary}66 0, transparent 42%), linear-gradient(165deg,#0b1020,${mixHex(T.secondary, "#0b1020", 0.55)})`;
    case "bold":
      return `linear-gradient(155deg,${T.primary},${T.secondary})`;
    case "sunset":
      return `linear-gradient(160deg,#fff3e0,#ffe0f0 55%,#e6e0ff)`;
    case "cream":
      return `radial-gradient(circle at 90% 6%, ${T.accent}33 0, transparent 40%), linear-gradient(170deg,#fffaf0,#fdecd2)`;
    case "mint":
      return `radial-gradient(circle at 10% 92%, ${T.primary}22 0, transparent 40%), linear-gradient(165deg,#effbf4,#d6f3e3)`;
    case "mono":
      return `radial-gradient(circle at 80% 10%, ${T.accent}44 0, transparent 36%), linear-gradient(180deg,#050505,#15151a)`;
    default:
      return null;
  }
}

/** Mixes two #hex colours: t=0 gives a, t=1 gives b. Used to keep "dark" backgrounds really dark whatever the brand colour is. */
export function mixHex(a: string, b: string, t: number): string {
  const parse = (h: string) => {
    const x = h.replace("#", "");
    const full = x.length === 3 ? x.split("").map((c) => c + c).join("") : x;
    const n = Number.parseInt(full.slice(0, 6), 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [128, 128, 128];
  };
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const m = (u: number, v: number) => Math.round(u + (v - u) * t).toString(16).padStart(2, "0");
  return `#${m(r1!, r2!)}${m(g1!, g2!)}${m(b1!, b2!)}`;
}

/**
 * The background a scene is painted on and whether it is dark. `dark` is worked out from the colours actually painted, never
 * assumed, so text and logo colour always match the surface (no white on pastel, no dark on dark).
 */
export function sceneSurface(layoutId: string, layoutDark: boolean, photoLayout: boolean, T: Theme): { bg: string; dark: boolean } {
  const lookBg = photoLayout ? null : lookBackground(T.look, T);
  const avgDark = (a: string, b: string) => (luminance(a) + luminance(b)) / 2 < 0.4;
  if (layoutId === "cta_end") {
    return { bg: `linear-gradient(155deg,${T.primary},${T.secondary})`, dark: avgDark(T.primary, T.secondary) };
  }
  if (lookBg) {
    if (T.look === "sunset" || T.look === "cream" || T.look === "mint") return { bg: lookBg, dark: false };
    if (T.look === "bold") return { bg: lookBg, dark: avgDark(T.primary, T.secondary) };
    return { bg: lookBg, dark: true };
  }
  if (layoutDark) return { bg: `linear-gradient(160deg,${mixHex(T.secondary, "#0b1020", 0.55)},#0b1020)`, dark: true };
  return { bg: "transparent", dark: false };
}

/** True when the spoken line says the website's name, so the website may be shown on screen next to it. */
export function spokenHas(voice: string, website: string): boolean {
  const host = website.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").toLowerCase();
  return host.length > 3 && (voice ?? "").toLowerCase().includes(host);
}

export const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Button text that never ends on a dangling word such as "at just" or "for". */
export const btnText = (s: string, n = 28) => {
  let t = (s ?? "").trim();
  if (t.length > n) t = t.slice(0, n + 1).replace(/\s+\S*$/, "");
  return t.replace(/(?:\s+(?:at|just|only|for|from|to|with|and|in|on|of|the|a|an|your|you|now))+$/i, "").replace(/[\s,.:;-]+$/, "");
};

const clip = (s: string, n: number) => {
  const t = (s ?? "").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(n)) return 0.5;
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
export const readableOn = (hex: string) => (luminance(hex) > 0.45 ? "#0f172a" : "#ffffff");

// ---------------------------------------------------------------- icons (24x24, stroke only)
const ICONS: Record<string, string> = {
  check: '<path d="M5 13l4 4L19 7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  heart: '<path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0112 6a5.5 5.5 0 019.5 6c-2.5 4.5-9.5 9-9.5 9z"/>',
  star: '<path d="M12 2l3 7 7 .6-5.3 4.7L18.5 22 12 18l-6.5 4 1.8-7.7L2 9.6 9 9z"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  cart: '<path d="M3 4h3l2.5 11h9L20 7H7"/><circle cx="9" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  pin: '<path d="M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  tag: '<path d="M3 12l9-9h8v8l-9 9z"/><circle cx="16" cy="8" r="1.4"/>',
  gift: '<rect x="4" y="9" width="16" height="11"/><path d="M12 9v11M3 9h18V6H3z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  camera: '<rect x="3" y="7" width="18" height="13" rx="2"/><circle cx="12" cy="13" r="3.5"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M16 13h3"/>',
  leaf: '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15zM5 19l8-8"/>',
  tools: '<path d="M14 6a4 4 0 005 5l-9 9-3-3z"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4"/>',
  book: '<path d="M4 5h7a3 3 0 013 3v12a3 3 0 00-3-3H4zM14 8a3 3 0 013-3h3v12h-3a3 3 0 00-3 3"/>',
  spark: '<path d="M12 3l2 6 6 3-6 3-2 6-2-6-6-3 6-3z"/>',
  whatsapp: '<path d="M4 20l1.4-4.2A8 8 0 1112 20a8 8 0 01-3.6-.9z"/><path d="M9 9c0 3 3 6 6 6"/>',
};
const ICON_NAMES = Object.keys(ICONS);
export const ICON_LIST = ICON_NAMES.join(", ");

function icon(name: string, color: string, size = 34) {
  const body = ICONS[name] ?? ICONS["spark"]!;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

// ---------------------------------------------------------------- shared CSS
function baseCss(T: Theme, dark: boolean) {
  const ink = dark ? "#ffffff" : "#0f172a";
  const soft = dark ? "rgba(255,255,255,.72)" : "#475569";
  const card = dark ? "rgba(255,255,255,.08)" : "#ffffff";
  const line = dark ? "rgba(255,255,255,.16)" : "rgba(15,23,42,.10)";
  return `${T.embedFont === false ? "" : FONT_CSS}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${T.H}px;margin:0;padding:0;overflow:hidden}
body{font-family:'Montserrat',Arial,Helvetica,sans-serif;color:${ink}}
@keyframes rise{from{opacity:0;transform:translateY(60px) scale(.96)}to{opacity:1;transform:none}}
@keyframes pop{0%{opacity:0;transform:scale(.6)}70%{opacity:1;transform:scale(1.06)}100%{opacity:1;transform:scale(1)}}
@keyframes wordlit{from{opacity:.3;transform:scale(.94)}to{opacity:1;transform:none}}
@keyframes wordin{from{opacity:0;transform:translateY(18px) scale(.9)}to{opacity:1;transform:none}}
@keyframes sweep{from{width:0}to{width:84px}}
@keyframes float1{from{transform:translate(0,0) scale(1)}to{transform:translate(70px,90px) scale(1.25)}}
@keyframes float2{from{transform:translate(0,0) scale(1.1)}to{transform:translate(-80px,-60px) scale(.9)}}
@keyframes zoomslow{from{transform:scale(1)}to{transform:scale(1.045)}}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
@keyframes wiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-8deg)}75%{transform:rotate(8deg)}}
@keyframes fillbar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.blob{position:absolute;border-radius:50%;filter:blur(60px);opacity:.28;z-index:0}
.b1{width:420px;height:420px;left:-120px;top:14%;background:${T.accent};animation:float1 6s ease-in-out infinite alternate}
.b2{width:460px;height:460px;right:-160px;bottom:12%;background:${dark ? T.primary : T.primary};opacity:${dark ? 0.5 : 0.2};animation:float2 7s ease-in-out infinite alternate}
.top,.body,.cap{position:relative;z-index:1}
.f{animation:zoomslow 6s ease-out both}
.body>*{animation:rise .55s cubic-bezier(.2,.9,.25,1.1) both}
.body>.bar{animation:sweep .5s .1s both}
.col>*,.body>div>.card,.body>div>.chip{animation:pop .6s cubic-bezier(.2,.9,.25,1.1) both}
.col>*:nth-child(2){animation-delay:.22s}.col>*:nth-child(3){animation-delay:.44s}.col>*:nth-child(4){animation-delay:.66s}.col>*:nth-child(5){animation-delay:.88s}
.ic svg{animation:wiggle 1.2s .8s ease-in-out 2}
.phone{animation:pop .7s cubic-bezier(.2,.9,.25,1.1) both}
.btn{animation:pop .6s .5s both,pulse 1.1s 1.2s ease-in-out infinite}
.cap .w{display:inline-block;opacity:.3;animation:wordlit .3s ease-out forwards}
.cap b.w{animation:wordlit .3s ease-out forwards,pulse .6s ease-in-out 1}
.prog i.on:last-child{transform-origin:left;animation:fillbar 4s linear both}
.f{position:relative;width:${W}px;height:${T.H}px;display:flex;flex-direction:column}
.top{height:${Math.round(T.H * 0.105)}px;padding:34px 40px 0 ${T.hasLogo ? 128 : 40}px;display:flex;align-items:center;gap:10px;font-weight:700;font-size:21px;color:${soft}}
.prog{position:absolute;left:40px;right:40px;top:18px;display:flex;gap:6px}
.prog i{flex:1;height:5px;border-radius:3px;background:${line}}
.prog i.on{background:${T.accent}}
.body{zoom:1.14;flex:1;padding:6px 42px 0;display:flex;flex-direction:column;justify-content:center;min-height:0}
.cap{padding:0 44px ${Math.round(T.H * 0.085)}px;text-align:center;font-weight:800;font-size:${T.H < 1000 ? 35 : 41}px;line-height:1.28;color:${ink}}
.cap b{font-weight:800;background:${T.accent};color:${T.onAccent};padding:1px 9px;border-radius:7px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
h1{font-weight:800;font-size:${T.H < 1000 ? 62 : 74}px;line-height:1.1;letter-spacing:-.5px}
h1 em,h2 em{font-style:normal;color:${T.accent}}
h2{font-weight:800;font-size:${T.H < 1000 ? 46 : 54}px;line-height:1.15}
.sub{margin-top:18px;font-size:33px;font-weight:600;line-height:1.35;color:${soft}}
.bar{width:84px;height:8px;border-radius:4px;background:${T.accent};margin:0 0 20px}
.card{background:${card};border:2px solid ${line};border-radius:28px;padding:26px 28px;box-shadow:0 14px 40px rgba(15,23,42,${dark ? 0 : 0.08})}
.ic{width:66px;height:66px;border-radius:20px;background:${T.accent};display:flex;align-items:center;justify-content:center;flex:none}
.row{display:flex;align-items:center;gap:20px}
.col{display:flex;flex-direction:column;gap:18px}
.t{font-weight:800;font-size:30px;line-height:1.2}
.d{font-weight:600;font-size:23px;line-height:1.3;color:${soft};margin-top:4px}
.chip{display:inline-flex;align-items:center;gap:10px;padding:14px 24px;border-radius:40px;background:${card};border:2px solid ${line};font-weight:800;font-size:25px}
.chip.a{background:${T.accent};color:${T.onAccent};border-color:${T.accent}}
.phone{width:430px;margin:0 auto;border-radius:56px;border:9px solid #0f172a;background:#fff;color:#0f172a;box-shadow:0 24px 60px rgba(15,23,42,.28);overflow:hidden}
.phone .notch{width:130px;height:28px;border-radius:0 0 18px 18px;background:#0f172a;margin:0 auto}
.phone .scr{padding:14px 18px 20px}
.btn{display:inline-block;background:${T.accent};color:${T.onAccent};font-weight:800;font-size:30px;padding:20px 46px;border-radius:60px}
`;
}

// ---------------------------------------------------------------- layouts
export interface Layout {
  id: string;
  use: string; // shown to the AI
  dark?: boolean; // paints its own dark/gradient background
  image?: "photo" | "art" | "video"; // needs a picture or stock clip under the page
  ok: (s: SceneFields) => boolean;
  html: (s: SceneFields, T: Theme) => string;
}

const heading = (s: SceneFields, tag = "h1") => `<div class="bar"></div><${tag}>${emph(s.title)}</${tag}>${s.sub ? `<div class="sub">${esc(clip(plain(s.sub), 120))}</div>` : ""}`;
/** **word** in a title becomes the accent colour. */
function emph(text: string) {
  return esc(clip(text, 90)).replace(/\*\*(.+?)\*\*/g, "<em>$1</em>");
}
const plain = (t: string) => (t ?? "").replace(/\*\*/g, "");
const items = (s: SceneFields, n = 5) => s.items.slice(0, n);
const hasItems = (n: number) => (s: SceneFields) => s.items.filter((x) => x.t).length >= n;

const phone = (inner: string) => `<div class="phone"><div class="notch"></div><div class="scr">${inner}</div></div>`;

export const LAYOUTS: Layout[] = [
  {
    id: "hook",
    use: "Opening line or any bold single message. Big headline (wrap one key word in **double stars**) and an optional subline.",
    ok: (s) => Boolean(s.title),
    html: (s) => `<div class="body">${heading(s)}</div>`,
  },
  {
    id: "brand_intro",
    use: "Introduce the brand: big name, then the tagline in sub. Use as scene 2 after a hook, or scene 1.",
    ok: (s) => Boolean(s.title),
    html: (s, T) => `<div class="body" style="align-items:center;text-align:center"><div class="bar" style="margin:0 auto 24px"></div>${T.hasLogo ? `<h1>${emph(s.title || s.sub)}</h1>${s.title && s.sub ? `<div class="sub">${esc(clip(plain(s.sub), 110))}</div>` : ""}` : `<h1>${esc(T.brand)}</h1>${s.sub || s.title ? `<div class="sub">${esc(clip(s.sub || s.title, 110))}</div>` : ""}`}</div>`,
  },
  {
    id: "statement",
    dark: true,
    use: "Dark full-screen big statement or promise. Title only (wrap one key word in **stars**), optional sub.",
    ok: (s) => Boolean(s.title),
    html: (s) => `<div class="body" style="justify-content:center">${heading(s)}</div>`,
  },
  {
    id: "stat_hero",
    use: "ONE big number or fact with its label (e.g. '10 min' / 'setup time'). Only if the number is in the brand information. stats[0]=value+label, title=short intro, sub=detail.",
    ok: (s) => Boolean(s.stats[0]?.v),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="card" style="margin-top:28px;text-align:center;padding:44px 20px"><div style="font-size:${T.H < 1000 ? 120 : 140}px;font-weight:800;line-height:1;color:${T.primary}">${esc(clip(s.stats[0]!.v, 10))}</div><div class="t" style="margin-top:14px">${esc(clip(s.stats[0]!.l, 40))}</div></div>${s.sub ? `<div class="sub" style="text-align:center">${esc(clip(s.sub, 100))}</div>` : ""}</div>`,
  },
  {
    id: "stat_grid",
    use: "2-4 numbers side by side. Only numbers found in the brand information. stats=[{v,l}], title=intro.",
    ok: (s) => s.stats.filter((x) => x.v).length >= 2,
    html: (s, T) => {
      const st = s.stats.filter((x) => x.v).slice(0, 4);
      return `<div class="body"><h2>${emph(s.title)}</h2><div style="margin-top:26px;display:grid;grid-template-columns:1fr 1fr;gap:18px">${st
        .map((x, i) => `<div class="card" style="text-align:center;padding:30px 12px;${i === 0 ? `background:${T.accent};border-color:${T.accent}` : ""}"><div style="font-size:56px;font-weight:800;line-height:1;color:${i === 0 ? T.onAccent : T.primary}">${esc(clip(x.v, 9))}</div><div class="d" style="color:${i === 0 ? T.onAccent : ""}">${esc(clip(x.l, 28))}</div></div>`)
        .join("")}</div></div>`;
    },
  },
  {
    id: "feature_cards",
    use: "2-4 benefits, features or services, each with an icon, short title and one line. items=[{t,d,i}].",
    ok: hasItems(2),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="col" style="margin-top:24px">${items(s, 4)
      .map((x) => `<div class="card row" style="padding:20px 24px"><div class="ic">${icon(x.i, T.onAccent, 34)}</div><div><div class="t">${esc(clip(x.t, 34))}</div>${x.d ? `<div class="d">${esc(clip(x.d, 70))}</div>` : ""}</div></div>`)
      .join("")}</div></div>`,
  },
  {
    id: "checklist",
    use: "3-5 things included, requirements or tips, shown with ticks. items=[{t}] short phrases.",
    ok: hasItems(3),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="col" style="margin-top:26px;gap:16px">${items(s, 5)
      .map((x) => `<div class="row card" style="padding:18px 24px;gap:18px"><div class="ic" style="width:50px;height:50px;border-radius:50%">${icon("check", T.onAccent, 28)}</div><div class="t" style="font-size:28px">${esc(clip(x.t, 48))}</div></div>`)
      .join("")}</div></div>`,
  },
  {
    id: "steps",
    use: "How it works: 3-4 numbered steps. items=[{t,d}] in order.",
    ok: hasItems(3),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="col" style="margin-top:26px;gap:0">${items(s, 4)
      .map((x, i, a) => `<div class="row" style="align-items:flex-start;gap:22px"><div style="display:flex;flex-direction:column;align-items:center"><div class="ic" style="width:60px;height:60px;border-radius:50%;font-weight:800;font-size:28px;color:${T.onAccent}">${i + 1}</div>${i < a.length - 1 ? `<div style="width:4px;height:44px;background:${T.accent};opacity:.4;margin:4px 0"></div>` : ""}</div><div style="padding-top:6px;padding-bottom:18px"><div class="t">${esc(clip(x.t, 34))}</div>${x.d ? `<div class="d">${esc(clip(x.d, 64))}</div>` : ""}</div></div>`)
      .join("")}</div></div>`,
  },
  {
    id: "timeline",
    dark: true,
    use: "Dark roadmap with 3-4 phases or stages, current one highlighted first. items=[{t,d}].",
    ok: hasItems(3),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="col" style="margin-top:26px;gap:16px">${items(s, 4)
      .map((x, i) => `<div class="card row" style="${i === 0 ? `border-color:${T.accent}` : ""}"><div class="chip ${i === 0 ? "a" : ""}" style="padding:10px 20px;font-size:22px">${i + 1}</div><div><div class="t">${esc(clip(x.t, 32))}</div>${x.d ? `<div class="d">${esc(clip(x.d, 60))}</div>` : ""}</div></div>`)
      .join("")}</div></div>`,
  },
  {
    id: "compare",
    use: "Before vs after, without vs with, old way vs our way. a=2-4 short points for the bad/old side, b=2-4 for the good/new side. title=intro; sub='Old way|New way' labels.",
    ok: (s) => s.a.filter(Boolean).length >= 1 && s.b.filter(Boolean).length >= 1,
    html: (s, T) => {
      const [la, lb] = (s.sub.includes("|") ? s.sub : "Before|After").split("|").map((x) => x.trim());
      const col = (label: string, list: string[], good: boolean) =>
        `<div class="card" style="flex:1;padding:22px 20px;${good ? `border-color:${T.accent};border-width:3px` : ""}"><div class="chip ${good ? "a" : ""}" style="padding:8px 18px;font-size:21px;margin-bottom:16px">${esc(clip(label, 14))}</div>${list
          .filter(Boolean)
          .slice(0, 4)
          .map((x) => `<div class="row" style="align-items:flex-start;gap:12px;margin-bottom:14px"><div style="flex:none;margin-top:3px">${icon(good ? "check" : "x", good ? T.primary : "#e11d48", 26)}</div><div class="d" style="margin:0;color:inherit;font-weight:700;font-size:22px">${esc(clip(x, 48))}</div></div>`)
          .join("")}</div>`;
      return `<div class="body"><h2>${emph(s.title)}</h2><div style="display:flex;gap:16px;margin-top:26px;align-items:stretch">${col(la || "Before", s.a, false)}${col(lb || "After", s.b, true)}</div></div>`;
    },
  },
  {
    id: "problem_solution",
    use: "A problem the audience feels (title) turned into your fix (sub). Two stacked cards with an arrow.",
    ok: (s) => Boolean(s.title && s.sub),
    html: (s, T) => `<div class="body"><div class="card" style="border-color:#fecdd3"><div class="row">${icon("x", "#e11d48", 40)}<div class="t" style="color:#be123c">${esc(clip(plain(s.title), 80))}</div></div></div><div style="text-align:center;margin:14px 0">${icon("arrow", T.primary, 44).replace("<svg", '<svg style="transform:rotate(90deg)"')}</div><div class="card" style="background:${T.accent};border-color:${T.accent}"><div class="row">${icon("check", T.onAccent, 40)}<div class="t" style="color:${T.onAccent}">${esc(clip(plain(s.sub), 90))}</div></div></div></div>`,
  },
  {
    id: "phone_post",
    use: "A social post shown inside a phone. title=post headline (short), sub=caption line. Good for social, content and marketing topics.",
    ok: (s) => Boolean(s.title),
    html: (s, T) =>
      `<div class="body">${phone(`<div class="row" style="gap:10px;margin-bottom:12px"><div class="ic" style="width:42px;height:42px;border-radius:50%">${icon("user", T.onAccent, 24)}</div><div style="font-weight:800;font-size:22px">${esc(clip(T.brand, 22).toLowerCase().replace(/\s+/g, ""))}</div></div><div style="border-radius:22px;padding:34px 22px;background:linear-gradient(150deg,${T.primary},${T.secondary});color:#fff;font-weight:800;font-size:30px;line-height:1.15;min-height:260px;overflow-wrap:anywhere;word-break:break-word">${emph(s.title).replace(/<em>/g, `<span style="color:${T.accent}">`).replace(/<\/em>/g, "</span>")}</div><div class="row" style="gap:16px;margin-top:14px">${icon("heart", "#0f172a", 28)}${icon("chat", "#0f172a", 28)}${icon("arrow", "#0f172a", 28)}</div><div style="font-weight:700;font-size:20px;margin-top:10px;line-height:1.3">${esc(clip(s.sub || s.title, 90))}</div>`)}</div>`,
  },
  {
    id: "phone_chat",
    use: "A chat conversation inside a phone: items alternate customer question (t) and brand reply (d). 2-4 items. Good for support, sales, DM and service topics.",
    ok: hasItems(1),
    html: (s, T) =>
      `<div class="body">${phone(`<div style="text-align:center;font-weight:800;font-size:22px;padding-bottom:12px;border-bottom:2px solid #e2e8f0;margin-bottom:14px">${esc(clip(T.brand, 24))}</div>${items(s, 3)
        .map((x) => `<div style="background:#eef2f7;border-radius:20px 20px 20px 6px;padding:14px 18px;font-weight:700;font-size:21px;margin-bottom:10px;max-width:82%">${esc(clip(x.t, 60))}</div>${x.d ? `<div style="background:${T.accent};color:${T.onAccent};border-radius:20px 20px 6px 20px;padding:14px 18px;font-weight:700;font-size:21px;margin:0 0 14px auto;max-width:82%">${esc(clip(x.d, 70))}</div>` : ""}`)
        .join("")}`)}${s.title ? `<div class="t" style="text-align:center;margin-top:22px">${emph(s.title)}</div>` : ""}</div>`,
  },
  {
    id: "phone_notify",
    use: "Phone with 2-4 notification cards (alerts, reminders, updates, results). items=[{t,d,i}].",
    ok: hasItems(2),
    html: (s, T) =>
      `<div class="body">${phone(`<div style="text-align:center;font-weight:800;font-size:46px;margin:8px 0 18px">9:41</div>${items(s, 4)
        .map((x) => `<div class="row" style="background:#f1f5f9;border-radius:22px;padding:14px 16px;margin-bottom:12px;gap:14px"><div class="ic" style="width:46px;height:46px;border-radius:14px">${icon(x.i, T.onAccent, 26)}</div><div><div style="font-weight:800;font-size:21px">${esc(clip(x.t, 30))}</div>${x.d ? `<div style="font-weight:600;font-size:18px;color:#475569">${esc(clip(x.d, 44))}</div>` : ""}</div></div>`)
        .join("")}`)}${s.title ? `<div class="t" style="text-align:center;margin-top:22px">${emph(s.title)}</div>` : ""}</div>`,
  },
  {
    id: "offer_card",
    dark: true,
    use: "An offer or deal ticket. ONLY if the brand information states the offer. title=offer headline, sub=terms line, items=[{t}] small perks.",
    ok: (s) => Boolean(s.title),
    html: (s, T) => `<div class="body"><div class="card" style="text-align:center;padding:44px 28px;border:3px dashed ${T.accent}"><div class="chip a" style="margin-bottom:22px">${icon("tag", T.onAccent, 24)}Offer</div><h1 style="font-size:58px">${emph(s.title)}</h1>${s.sub ? `<div class="sub">${esc(clip(s.sub, 90))}</div>` : ""}<div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:24px">${items(s, 4).filter((x) => x.t).map((x) => `<span class="chip" style="font-size:21px;padding:10px 18px">${esc(clip(x.t, 26))}</span>`).join("")}</div></div></div>`,
  },
  {
    id: "tags",
    use: "A cloud of 4-8 short chips: services, products, categories, who it is for. items=[{t}].",
    ok: hasItems(3),
    html: (s) => `<div class="body"><h2>${emph(s.title)}</h2><div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:28px">${items(s, 8).filter((x) => x.t).map((x, i) => `<span class="chip ${i % 3 === 0 ? "a" : ""}">${esc(clip(x.t, 26))}</span>`).join("")}</div></div>`,
  },
  {
    id: "question",
    use: "A question the audience asks (title) and a direct answer (sub). Good for FAQs, myths and explainers.",
    ok: (s) => Boolean(s.title && s.sub),
    html: (s, T) => `<div class="body"><div class="card"><div class="chip a" style="margin-bottom:18px">Q</div><h2>${emph(s.title)}</h2></div><div class="card" style="margin-top:18px;background:${T.accent};border-color:${T.accent}"><div class="chip" style="margin-bottom:14px;font-size:21px">Answer</div><div class="t" style="color:${T.onAccent};font-size:32px">${esc(clip(plain(s.sub), 110))}</div></div></div>`,
  },
  {
    id: "photo_hero",
    image: "photo",
    use: "Full-screen real photo with the headline over it. img=a concrete photo idea (people, place, action; no text). Uses one image: max 2 per video.",
    ok: (s) => Boolean(s.title && s.img),
    html: (s, T) => `<div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.82) 0%,rgba(0,0,0,.35) 50%,rgba(0,0,0,.1) 100%)"></div><div class="body" style="position:relative;justify-content:flex-end;padding-bottom:30px;color:#fff"><div class="bar"></div><h1 style="color:#fff;text-shadow:0 3px 16px rgba(0,0,0,.5)">${emph(s.title)}</h1>${s.sub ? `<div class="sub" style="color:rgba(255,255,255,.85)">${esc(clip(s.sub, 100))}</div>` : ""}</div>`,
  },
  {
    id: "broll",
    image: "video",
    use: "A real stock VIDEO clip plays full-screen behind the headline. img = a concrete, common scene to search for in a stock library (for example 'shop owner at counter', 'typing on laptop', 'busy city street', 'team meeting'). Use when the message is about real people, work, shops, results or everyday life. Several allowed per video.",
    ok: (s) => Boolean(s.title && s.img),
    html: (s) => `<div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.85) 0%,rgba(0,0,0,.45) 55%,rgba(0,0,0,.3) 100%)"></div><div class="body" style="position:relative;justify-content:flex-end;padding-bottom:30px;color:#fff"><div class="bar"></div><h1 style="color:#fff;text-shadow:0 3px 16px rgba(0,0,0,.5)">${emph(s.title)}</h1>${s.sub ? `<div class="sub" style="color:rgba(255,255,255,.88)">${esc(clip(s.sub, 100))}</div>` : ""}</div>`,
  },
  {
    id: "split_photo",
    image: "photo",
    use: "Real photo in the top half, a white text card below. img=photo idea. Uses one image: max 2 per video.",
    ok: (s) => Boolean(s.title && s.img),
    html: (s, T) => `<div style="position:absolute;left:0;right:0;bottom:0;height:${Math.round(T.H * 0.5)}px;background:#fff;border-radius:40px 40px 0 0;box-shadow:0 -14px 40px rgba(15,23,42,.18)"></div><div class="body" style="position:relative;justify-content:flex-end;padding-bottom:${Math.round(T.H * 0.17)}px"><div class="bar"></div><h2 style="color:#0f172a">${emph(s.title)}</h2>${s.sub ? `<div class="sub" style="color:#475569">${esc(clip(s.sub, 90))}</div>` : ""}</div>`,
  },
  {
    id: "illustration",
    image: "art",
    use: "Headline on top and a rounded card with a flat illustration of ONE object (img = the object, e.g. 'a shopping bag'). Uses one image: max 2 per video.",
    ok: (s) => Boolean(s.title && s.img),
    html: (s, T) => `<div class="body" style="justify-content:flex-start;padding-top:${Math.round(T.H * 0.02)}px">${heading(s, "h2")}</div>`,
  },
  {
    id: "contact",
    use: "How to reach the brand: title='Get in touch' style line; items=[{t,i}] each a contact line (website, phone, WhatsApp, address) ONLY from the brand information; i is whatsapp/phone/globe/mail/pin.",
    ok: hasItems(1),
    html: (s, T) => `<div class="body"><h2>${emph(s.title)}</h2><div class="col" style="margin-top:26px">${items(s, 4).filter((x) => x.t).map((x) => `<div class="card row" style="padding:18px 22px"><div class="ic" style="width:56px;height:56px">${icon(x.i, T.onAccent, 30)}</div><div class="t" style="font-size:27px">${esc(clip(x.t, 40))}</div></div>`).join("")}</div></div>`,
  },
  {
    id: "dashboard",
    use: "An app or dashboard window showing 3-4 things the product tracks or does, as rows with progress bars and a rising trend line. items=[{t}] short names. Shows NO numbers unless stats=[{v,l}] come from the brand information (then shown as chips).",
    ok: hasItems(3),
    html: (s, T) => {
      const widths = [88, 72, 58, 44];
      const chips = s.stats.filter((x) => x.v).slice(0, 2).map((x) => `<span style="display:inline-block;margin:0 10px 12px 0;padding:8px 16px;border-radius:14px;background:${T.accent};color:${T.onAccent};font-weight:800;font-size:26px">${esc(clip(x.v, 9))} <span style="font-weight:600;font-size:20px">${esc(clip(x.l, 20))}</span></span>`).join("");
      const rows = items(s, 4).filter((x) => x.t).map((x, i) => `<div style="margin:16px 0"><div class="t" style="font-size:26px">${esc(clip(x.t, 34))}</div><div style="height:16px;border-radius:8px;background:rgba(15,23,42,.09);margin-top:8px"><div style="height:16px;border-radius:8px;background:${T.accent};width:${widths[i] ?? 40}%;transform-origin:left;animation:fillbar 1.1s ${(0.2 + i * 0.25).toFixed(2)}s both"></div></div></div>`).join("");
      return `<div class="body"><h2>${emph(s.title)}</h2><div class="card" style="margin-top:24px;padding:0;overflow:hidden"><div style="display:flex;gap:8px;padding:16px 22px;border-bottom:2px solid rgba(15,23,42,.08)"><i style="width:14px;height:14px;border-radius:50%;background:#f87171"></i><i style="width:14px;height:14px;border-radius:50%;background:#fbbf24"></i><i style="width:14px;height:14px;border-radius:50%;background:#34d399"></i></div><div style="padding:20px 26px 10px">${chips}${rows}<svg viewBox="0 0 300 70" style="width:100%;height:86px;margin-top:6px"><polyline points="0,60 50,52 100,55 150,34 200,28 250,14 300,6" fill="none" stroke="${T.primary}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div></div>`;
    },
  },
  {
    id: "wall_text",
    use: "Bold text on a plain background, like a creator's text post: ONE strong statement of 12 to 26 words in title, optional short sub. Good for opinions, mistakes and hard truths.",
    ok: (s) => plain(s.title).split(/\s+/).length >= 8,
    html: (s, T) => `<div class="body" style="justify-content:center"><h2 style="font-size:${plain(s.title).length > 120 ? 40 : 48}px;line-height:1.22">${esc(clip(s.title, 190)).replace(/\*\*(.+?)\*\*/g, "<em>$1</em>")}</h2>${s.sub ? `<div class="sub" style="margin-top:28px">${esc(clip(plain(s.sub), 90))}</div>` : ""}</div>`,
  },
  {
    id: "kinetic_stack",
    use: "2 to 4 giant words stacked one under the other, each on its own line (title words split by spaces, 2 to 6 words). Good for punchy rhythms like 'Post. Learn. Repeat.' or a one-line promise.",
    ok: (s) => { const n = plain(s.title).split(/\s+/).filter(Boolean).length; return n >= 2 && n <= 6; },
    html: (s, T) => `<div class="body" style="justify-content:center">${plain(s.title).split(/\s+/).filter(Boolean).slice(0, 6).map((w, i) => `<div style="font-weight:800;font-size:${plain(s.title).length > 22 ? 110 : 140}px;line-height:1;letter-spacing:-3px;text-transform:uppercase;${i % 2 ? `color:${T.accent}` : ""};animation:rise .5s ${(i * 0.22).toFixed(2)}s both">${esc(w.replace(/[.,!?]+$/, ""))}</div>`).join("")}${s.sub ? `<div class="sub" style="margin-top:34px">${esc(clip(plain(s.sub), 90))}</div>` : ""}</div>`,
  },
  {
    id: "notes_list",
    use: "A phone Notes app screen: title is the note's heading and items=[{t}] are 3 to 5 short lines (steps, rules, a checklist). Feels like a creator showing their own notes.",
    ok: hasItems(3),
    html: (s, T) => `<div class="body"><div class="phone" style="width:560px;border-width:8px"><div class="notch"></div><div class="scr" style="background:#fffdf5;padding:22px 26px 36px;min-height:640px"><div style="display:flex;justify-content:space-between;color:#d99a00;font-weight:700;font-size:21px;margin-bottom:18px"><span>&lsaquo; Notes</span><span>&#8226;&#8226;&#8226;</span></div><div style="font-weight:800;font-size:36px;line-height:1.15;margin-bottom:20px">${esc(clip(plain(s.title), 60))}</div>${items(s, 5).map((x, i) => `<div style="display:flex;gap:16px;align-items:flex-start;padding:13px 0;border-top:1px solid #ece6d0;animation:rise .45s ${(0.2 + i * 0.28).toFixed(2)}s both"><div style="width:30px;height:30px;border-radius:50%;border:3px solid #d99a00;flex:none;margin-top:3px"></div><div style="font-weight:600;font-size:27px;line-height:1.3">${esc(clip(x.t, 60))}</div></div>`).join("")}</div></div></div>`,
  },
  {
    id: "reply_comment",
    use: "Replying to a viewer's comment: sub is the comment or question a customer might ask (max 14 words), title is the answer headline. Feels like a creator answering a follower.",
    ok: (s) => Boolean(s.title && s.sub),
    html: (s, T) => `<div class="body" style="justify-content:center"><div style="background:#fff;color:#0f172a;border-radius:28px;padding:22px 26px;box-shadow:0 14px 40px rgba(15,23,42,.18);animation:pop .6s both"><div style="display:flex;gap:14px;align-items:center;margin-bottom:10px"><div style="width:44px;height:44px;border-radius:50%;background:${T.accent}"></div><div style="font-weight:700;font-size:21px;color:#64748b">A customer asked</div></div><div style="font-weight:700;font-size:30px;line-height:1.3">${esc(clip(plain(s.sub), 100))}</div></div><div style="margin:12px 0 0 40px;width:0;height:0;border-left:16px solid transparent;border-right:16px solid transparent;border-top:20px solid #fff"></div><h2 style="margin-top:34px;animation:rise .6s .5s both">${emph(s.title)}</h2></div>`,
  },
  {
    id: "ask_sticker",
    use: "An 'Ask me a question' sticker: sub is the follower's question (max 14 words), title is the direct answer. Looks like an Instagram question sticker above the answer.",
    ok: (s) => Boolean(s.title && s.sub),
    html: (s, T) => `<div class="body" style="justify-content:center"><div style="background:#fff;color:#0f172a;border-radius:26px;overflow:hidden;box-shadow:0 14px 40px rgba(15,23,42,.18);animation:pop .6s both"><div style="background:linear-gradient(90deg,#f58529,#dd2a7b,#8134af);color:#fff;font-weight:800;font-size:22px;text-align:center;padding:14px">Ask me a question</div><div style="font-weight:700;font-size:31px;line-height:1.3;padding:26px 28px;text-align:center">${esc(clip(plain(s.sub), 100))}</div></div><h2 style="margin-top:40px;animation:rise .6s .5s both">${emph(s.title)}</h2></div>`,
  },
  {
    id: "myth_stamp",
    use: "A wrong belief struck out with a big rotated stamp: title is the wrong belief (max 14 words), items=[{t:\"GALAT\" or \"MYTH\" or \"NOT TRUE\"}] is the stamp word, sub is the true fact (max 16 words). The stamp slams in over the struck line.",
    ok: (s) => Boolean(s.title),
    html: (s, T) => `<div class="body" style="justify-content:center"><div style="background:#fff;color:#0f172a;border-radius:28px;padding:34px 34px 74px;box-shadow:0 14px 40px rgba(15,23,42,.18);position:relative;animation:pop .6s both"><div style="font-size:23px;font-weight:700;color:#64748b;margin-bottom:10px">${esc(T.brand)}</div><div style="font-weight:800;font-size:${plain(s.title).length > 70 ? 38 : 46}px;line-height:1.2;text-decoration:line-through;text-decoration-thickness:5px;text-decoration-color:#dc2626">${esc(clip(plain(s.title), 110))}</div><div style="position:absolute;right:22px;bottom:-34px;transform:rotate(-8deg);background:#fff;border:7px solid #dc2626;color:#dc2626;border-radius:16px;padding:6px 26px;font-weight:800;font-size:64px;letter-spacing:2px;animation:pop .5s .5s both">${esc(clip(s.items[0]?.t || "MYTH", 12).toUpperCase())}</div></div>${s.sub ? `<div class="sub" style="margin-top:70px;font-size:34px;color:inherit;font-weight:800;line-height:1.3">${emph(s.sub)}</div>` : ""}</div>`,
  },
  {
    id: "series_card",
    use: "One item of a numbered series (\"Tip 3 of 7\", \"Mistake 2 of 5\"): items=[{t:\"3 / 7\"}] is the counter, title is this item's headline (max 10 words), sub is one line of detail. Use the SAME counter style in every scene of the series so the viewer sees progress.",
    ok: (s) => Boolean(s.title),
    html: (s, T) => `<div class="body" style="justify-content:center"><div style="display:flex;align-items:center;gap:18px;margin-bottom:28px"><div style="background:${T.accent};color:${T.onAccent};border-radius:22px;padding:12px 28px;font-weight:800;font-size:46px;letter-spacing:1px;animation:pop .5s both">${esc(clip(s.items[0]?.t || "1 / 5", 10))}</div><div style="flex:1;height:10px;border-radius:5px;background:rgba(127,127,127,.25);overflow:hidden"><div style="height:100%;width:${(() => { const m = /(\d+)\s*(?:\/|of)\s*(\d+)/i.exec(s.items[0]?.t || ""); return m ? Math.min(100, Math.round((Number(m[1]) / Math.max(1, Number(m[2]))) * 100)) : 40; })()}%;background:${T.accent};transform-origin:left;animation:fillbar .8s .2s both"></div></div></div><h1 style="font-size:${plain(s.title).length > 48 ? 58 : 72}px">${emph(s.title)}</h1>${s.sub ? `<div class="sub" style="font-size:32px">${esc(clip(plain(s.sub), 130))}</div>` : ""}</div>`,
  },
  {
    id: "toggle_setting",
    use: "A phone settings row with a switch that flips: title is the setting name (max 6 words), items=[{t:\"ON\" or \"OFF\"}] is the final state the switch lands on, sub is the one-line reason it matters. Use for any 'turn this on/off' tip.",
    ok: (s) => Boolean(s.title),
    html: (s, T) => { const on = /on/i.test(s.items[0]?.t || "ON") && !/off/i.test(s.items[0]?.t || ""); return `<div class="body" style="justify-content:center"><div class="card" style="background:#fff;color:#0f172a;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:34px 34px"><div style="font-weight:800;font-size:38px;line-height:1.2">${esc(clip(plain(s.title), 60))}</div><div style="flex:none;width:150px;height:84px;border-radius:42px;background:${on ? T.accent : "#cbd5e1"};position:relative"><div style="position:absolute;top:8px;left:${on ? 74 : 8}px;width:68px;height:68px;border-radius:50%;background:#fff;box-shadow:0 4px 12px rgba(0,0,0,.3)"></div></div></div>${s.sub ? `<div class="sub" style="margin-top:34px;font-size:34px;font-weight:800;line-height:1.3">${emph(s.sub)}</div>` : ""}</div>`; },
  },
  {
    id: "cta_end",
    dark: true,
    use: "FINAL scene only: call to action with the brand name, a button and the website.",
    ok: () => true,
    html: (s, T) => `<div class="body" style="justify-content:center">${T.hasLogo ? "" : `<div class="chip" style="align-self:flex-start;margin-bottom:26px">${esc(T.brand)}</div>`}<h1>${emph(s.title || T.cta)}</h1>${s.sub ? `<div class="sub">${esc(clip(s.sub, 100))}</div>` : ""}<div style="margin-top:40px"><span class="btn">${esc(s.btn ? clip(s.btn, 28) : btnText(T.cta))} &rarr;</span></div>${T.website && (!s.btn || spokenHas(s.voice, T.website)) ? `<div class="sub" style="margin-top:22px;font-weight:700">${esc(T.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</div>` : ""}</div>`,
  },
];

export const LAYOUT_BY_ID = new Map(LAYOUTS.map((l) => [l.id, l]));

/** Compact catalogue text for the AI. */
export function layoutCatalogue(): string {
  return LAYOUTS.filter((l) => l.id !== "cta_end")
    .map((l) => `- ${l.id}: ${l.use}`)
    .join("\n");
}

// ---------------------------------------------------------------- caption + frame
const STOP = new Set("the and for with that this from your you are our not but have has will can get all any more most into over about than then them they their what when where which while also just only very like make made".split(" "));

/** Highlights up to two key words of the spoken line, taken from the scene headline. */
function captionHtml(voice: string, title: string, dur?: number) {
  const keys = new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !STOP.has(w)),
  );
  let used = 0;
  const words = voice.split(/\s+/).filter(Boolean);
  // words appear one after another across the estimated speaking time (about 2.4 words a second)
  // With the real voice length, the words are spread across it (the last word lands just before the line ends).
  const step = dur && dur > 0.6
    ? Math.min(0.7, Math.max(0.12, (dur * 0.88 - 0.25) / Math.max(1, words.length)))
    : Math.min(0.42, Math.max(0.18, ((words.length / 2.4) * 0.9) / Math.max(1, words.length)));
  return words
    .map((w, i) => {
      const bare = w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      const delay = (0.25 + i * step).toFixed(2);
      if (used < 2 && bare.length > 3 && keys.has(bare)) {
        used += 1;
        return `<b class="w" style="animation-delay:${delay}s">${esc(w)}</b>`;
      }
      return `<span class="w" style="animation-delay:${delay}s">${esc(w)}</span>`;
    })
    .join(" ");
}

export function renderScene(s: SceneFields, T: Theme, index: number, total: number, isLast: boolean) {
  let layout = isLast ? LAYOUT_BY_ID.get("cta_end")! : (LAYOUT_BY_ID.get(s.layout) ?? LAYOUT_BY_ID.get("hook")!);
  if (!layout.ok(s)) layout = LAYOUT_BY_ID.get("hook")!;
  // A scene with no headline shows its spoken line. A Hindi (Devanagari) line cannot be drawn with the embedded Latin font,
  // so its Roman-script version (say) is used, and without one the scene keeps whatever words it has.
  const titleFallback = /[\u0900-\u097F]/.test(s.voice) ? (s.say ?? "") : s.voice;
  const fields = layout.id === "hook" && !s.title && titleFallback ? { ...s, title: clip(titleFallback, 60) } : s;
  const photoLayout = Boolean(layout.image);
  const { bg, dark } = sceneSurface(layout.id, Boolean(layout.dark), photoLayout, T);
  // no progress strip across the top of the reel
  const prog = "";
  void total; void index;
  // over a photo the strip and caption must be white
  const onPhoto = layout.id === "photo_hero" || layout.id === "broll";
  const topPhoto = layout.id === "photo_hero" || layout.id === "split_photo" || layout.id === "broll";
  const html = `<div class="f" style="background:${bg}"><div class="blob b1"></div><div class="blob b2"></div><div class="prog">${prog}</div><div class="top"${topPhoto ? ' style="color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.5)"' : ""}>${T.hasLogo ? "" : esc(T.brand)}</div>${layout.html(fields, T)}${(() => {
    // Captions: the spoken line, word by word. Hindi voice-overs are captioned with their Roman-script (Hinglish) line.
    const capText = /[\u0900-\u097F]/.test(s.voice) ? (s.say ?? "") : s.voice;
    return capText ? `<div class="cap"${onPhoto ? ' style="color:#fff"' : ""}>${captionHtml(capText, `${fields.title} ${fields.sub}`, s.dur)}</div>` : "";
  })()}</div>`; // no burned-in captions on Hindi voice-overs
  return {
    layout: { ...layout, dark },
    asset: {
      type: "html5",
      html,
      css: baseCss(T, dark),
    },
  };
}

/** The persistent light dotted background that shows under every non-dark layout. */
export function dottedBackground(T: Theme) {
  return {
    type: "html5",
    html: "<div></div>",
    css: `html,body{margin:0;padding:0;width:${W}px;height:${T.H}px;overflow:hidden}body{background-color:#f5f6fa;background-image:radial-gradient(rgba(15,23,42,.15) 2px,transparent 2.6px);background-size:30px 30px}`,
  };
}

// no "zoom": it scales the whole scene (captions included) to several times its size for a moment
export const TRANSITIONS = ["fade", "slideUp", "slideLeft", "slideUp", "fade", "slideRight"] as const;
