/**
 * Presenter Reel: a talking presenter (HeyGen avatar) reading a short script written by the Brand Brain, then
 * composed by Shotstack with the brand's own overlays: logo, offer headline, a 3-point checklist and a
 * "WhatsApp now" end card. Server-only.
 *
 * Switch on with PRESENTER_REELS=on. Env:
 *   HEYGEN_API_KEY         (required)
 *   HEYGEN_AVATAR_ID       (required) the avatar / look id picked in HeyGen
 *   HEYGEN_VOICE_ID        optional voice id. Empty = the avatar's own default voice
 *   HEYGEN_VOICE_ID_HI     optional voice id used when the reel is spoken in Hindi (falls back to HEYGEN_VOICE_ID)
 *   HEYGEN_AVATAR_ENGINE   avatar_iv (default) | avatar_v | avatar_iii | heygen-avatar-6 | heygen-avatar-6-turbo
 *   HEYGEN_RESOLUTION      720p (default) | 1080p
 *   PRESENTER_SHARE        percent of reel days that use the presenter (default 40); the rest use the standard reel
 *   HEYGEN_DAILY_RENDER_CAP  presenter reels per day (default 3, "off" = no limit)
 *
 * A failed or refused presenter job never blocks the reel: the queue falls back to the standard explainer reel.
 */
import { cleanColor } from "@/lib/poster.server";
import { esc, readableOn, W } from "@/lib/explainer-layouts.server";
import { FONT_CSS } from "@/lib/explainer-font.server";
import { whatsappLink } from "@/lib/caption-url";

const API = "https://api.heygen.com/v3";
const H = 1280;

export function presenterEnabled(): boolean {
  return (
    (process.env["PRESENTER_REELS"] ?? "").trim().toLowerCase() === "on" &&
    Boolean(process.env["HEYGEN_API_KEY"]?.trim()) &&
    Boolean(process.env["HEYGEN_AVATAR_ID"]?.trim())
  );
}

/**
 * Not every reel is a presenter reel. PRESENTER_SHARE (percent, default 40) of a brand's reel days use the presenter;
 * the rest keep the standard reel. The choice is fixed by the date, so a day always gets the same answer.
 */
export function presenterTurn(seed: string): boolean {
  const raw = Number.parseInt(process.env["PRESENTER_SHARE"] ?? "40", 10);
  const share = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 40;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100 < share;
}

export interface PresenterPlan {
  /** Exactly what the presenter says (about 10 to 12 seconds). */
  script: string;
  /** Short on-screen headline (the offer or the promise). */
  headline: string;
  /** Three short benefit points for the checklist. */
  points: string[];
  /** Small tag on the end card, e.g. the service category. */
  tag: string;
  /** End-card action line. */
  cta: string;
  language: "en" | "hi";
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["script", "headline", "points", "tag", "cta"],
  properties: {
    script: { type: "string" },
    headline: { type: "string" },
    points: { type: "array", items: { type: "string" } },
    tag: { type: "string" },
    cta: { type: "string" },
  },
} as const;

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\*+/g, "").replace(/\s+/g, " ").trim().slice(0, max);

/** The Brand Brain writes ONE offer: a hook, a proof line, three benefits and a call to action. */
export async function writePresenterPlan(
  brand: unknown,
  item: { title?: string | null; summary?: string | null; video_script?: string | null },
  language: "en" | "hi",
): Promise<PresenterPlan> {
  const [{ chatJSON }, { brandContext }] = await Promise.all([import("@/lib/ai.server"), import("@/lib/content.server")]);
  const ctx = brandContext(brand as never);
  const b = brand as Record<string, unknown> | null;
  const name = String(b?.["business_name"] ?? "");
  const out = await chatJSON<Record<string, unknown>>(
    `You write the script for an 18 to 20 second vertical video of a presenter talking to camera, in the style of a strong Indian small-business offer reel. Plain, human, specific, confident. Present ONE concrete offer of THIS brand. Never invent prices, numbers, awards, statistics, customers or ratings that are not in the brand information. Follow the brand's positioning exactly: never describe it as anything the brand information does not say it is. ${language === "hi" ? "The spoken script is in natural conversational Hindi written in Devanagari; every on-screen field is plain English." : "Write every word in plain English only."}`,
    `${ctx}

Topic: ${item.title ?? ""}
Summary: ${item.summary ?? ""}
Draft: ${item.video_script ?? ""}

Return JSON with:
- "script": what the presenter says. Exactly 4 short sentences, 40 to 46 words in total: (1) a hook of at most 8 words that puts the strongest claim, number from the brand information, or sharp question FIRST, (2) the one offer or promise, in the brand's own words, (3) one concrete proof or benefit from the brand information, (4) tell people to message ${name} on WhatsApp now. Say the brand name "${name}" in full, never abbreviate it.
- "headline": on-screen offer line, max 7 words, the brand's own words.
- "points": exactly 3 benefit points, each max 5 words, taken from the brand's products, services or positioning.
- "tag": 1 to 3 words naming the category of the offer.
- "cta": the end-card action line, max 5 words.`,
    SCHEMA as unknown as Record<string, unknown>,
  );
  // Never keep a number the brand did not give us.
  const facts = ctx.replace(/[,\s]/g, "").toLowerCase();
  const numbersOk = (t: string) => (t.match(/\d+(?:\.\d+)?/g) ?? []).every((n) => facts.includes(n));
  const script = clean(out["script"], 340);
  const headline = clean(out["headline"], 70);
  const points = (Array.isArray(out["points"]) ? out["points"] : []).map((p) => clean(p, 40)).filter(Boolean).slice(0, 3);
  if (script.split(/\s+/).length < 8 || points.length < 2) throw new Error("The presenter script came back incomplete.");
  if (!numbersOk(`${script} ${headline} ${points.join(" ")}`)) throw new Error("The presenter script used a number that is not in the brand information.");
  return { script, headline, points, tag: clean(out["tag"], 24), cta: clean(out["cta"], 40) || "Message us now", language };
}

function heygenHeaders() {
  const k = process.env["HEYGEN_API_KEY"]?.trim();
  if (!k) throw new Error("Presenter video is not configured (missing HEYGEN_API_KEY).");
  return { "x-api-key": k, "content-type": "application/json" };
}

/** Starts the HeyGen render. Returns the HeyGen video id. */
export async function submitPresenter(plan: PresenterPlan, colors?: { secondary?: string; primary?: string } | null): Promise<string> {
  const { spendGuard, recordSpend } = await import("@/lib/spend-guard.server");
  await spendGuard("heygen_render");
  const avatarId = process.env["HEYGEN_AVATAR_ID"]?.trim();
  const voiceId = (plan.language === "hi" && process.env["HEYGEN_VOICE_ID_HI"]?.trim()) || process.env["HEYGEN_VOICE_ID"]?.trim();
  if (!avatarId) throw new Error("Presenter video is not configured (HEYGEN_AVATAR_ID).");
  const engine = (process.env["HEYGEN_AVATAR_ENGINE"] ?? "avatar_iv").trim() || "avatar_iv";
  const resolution = (process.env["HEYGEN_RESOLUTION"] ?? "720p").trim() === "1080p" ? "1080p" : "720p";
  const bg = cleanColor(colors?.secondary, "#0f172a");
  const res = await fetch(`${API}/videos`, {
    method: "POST",
    headers: { ...heygenHeaders(), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({
      type: "avatar",
      avatar_id: avatarId,
      script: plan.script,
      // Without a voice id HeyGen uses the avatar's own default voice.
      ...(voiceId ? { voice_id: voiceId } : {}),
      title: "Presenter reel",
      aspect_ratio: "9:16",
      resolution,
      background: { type: "color", value: bg },
      engine: { type: engine },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HeyGen request failed [${res.status}]: ${text.slice(0, 400)}`);
  const id = (JSON.parse(text) as { data?: { video_id?: string } }).data?.video_id;
  if (!id) throw new Error("HeyGen did not return a video id.");
  await recordSpend("heygen_render", { units: Math.max(5, Math.round(plan.script.split(/\s+/).length / 2.5)), meta: engine });
  return id;
}

export async function heygenStatus(
  id: string,
): Promise<{ status: "queued" | "in_progress" | "completed" | "failed"; url?: string; duration?: number; error?: string }> {
  const res = await fetch(`${API}/videos/${id}`, { headers: heygenHeaders() });
  const text = await res.text();
  if (!res.ok) throw new Error(`HeyGen status check failed [${res.status}]: ${text.slice(0, 300)}`);
  const d = (JSON.parse(text) as { data?: Record<string, unknown> }).data ?? {};
  const s = String(d["status"] ?? "").toLowerCase();
  if (s === "completed") return { status: "completed", url: String(d["video_url"] ?? ""), ...(Number(d["duration"]) ? { duration: Number(d["duration"]) } : {}) };
  if (s === "failed") return { status: "failed", error: String(d["failure_message"] ?? "HeyGen render failed.") };
  if (s === "processing") return { status: "in_progress" };
  return { status: "queued" };
}

/** "9266014951" or "+91 92660 14951" -> "+91 92660 14951". */
function displayNumber(whatsapp: string | null | undefined): string {
  const link = whatsappLink(whatsapp);
  const digits = link.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

const host = (u: string) => u.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");

export interface ComposeInput {
  heygenUrl: string;
  seconds: number;
  plan: PresenterPlan;
  brandName: string;
  website: string;
  whatsapp?: string | null;
  logoUrl?: string | null;
  logoTone?: "light" | "dark" | null;
  logoInk?: string | null;
  logoWhite?: string | null;
  logoRatio?: number;
  colors?: { primary?: string; secondary?: string; accent?: string } | null;
}

export function buildPresenterTimeline(input: ComposeInput, embedFont = true) {
  const c = input.colors ?? {};
  const primary = cleanColor(c.primary, "#4f46e5");
  const accent = cleanColor(c.accent, "#f59e0b");
  const d = Math.max(6, Math.min(30, input.seconds || 12));
  const endStart = Math.max(3, d - 2.6);
  const font = embedFont ? FONT_CSS : "";
  const base = `${font}html,body{margin:0;padding:0;overflow:hidden;background:transparent;font-family:'Montserrat',Arial,Helvetica,sans-serif}`;
  const number = displayNumber(input.whatsapp);
  const action = number ? `WhatsApp now ${number}` : host(input.website) || input.brandName;

  const tracks: unknown[] = [];

  // End card over the presenter: tag, service, WhatsApp pill.
  tracks.push({
    clips: [
      {
        asset: {
          type: "html5",
          html: `<div class='w'><div class='tag'>${esc(input.plan.tag.toUpperCase())}</div><div class='h'>${esc(input.plan.headline)}</div><div class='p'>${esc(action)}</div><div class='s'>${esc(host(input.website))}</div></div>`,
          css: `${base}.w{width:${W}px;height:${H}px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:0 44px 150px;box-sizing:border-box;background:linear-gradient(180deg,rgba(8,12,24,0) 30%,rgba(8,12,24,.88) 100%)}.tag{background:${accent};color:${readableOn(accent)};font-weight:800;font-size:26px;letter-spacing:2px;padding:10px 26px;border-radius:10px}.h{margin-top:22px;color:#fff;font-weight:800;font-size:54px;line-height:1.12;text-align:center}.p{margin-top:30px;background:#25D366;color:#fff;font-weight:800;font-size:36px;padding:20px 38px;border-radius:60px;text-align:center}.s{margin-top:18px;color:#e2e8f0;font-weight:600;font-size:28px}`,
          width: W,
          height: H,
        },
        start: endStart,
        length: d - endStart,
        transition: { in: "fade" },
      },
    ],
  });

  // Cutaways: every few seconds the presenter is interrupted by a full-screen card for one benefit (like the
  // B-roll and UI cutaways of strong talking-head reels). The voice continues underneath.
  const pts = input.plan.points.slice(0, 3);
  const firstCut = 4.2;
  const slot = pts.length ? Math.max(2.4, (endStart - firstCut - 0.4) / pts.length) : 0;
  const cutClips = pts.map((pt, i) => {
    const s = firstCut + i * slot;
    const len = Math.max(1.4, Math.min(2.2, slot - 0.5));
    return {
      asset: {
        type: "html5",
        html: `<div class='c'><div class='n'>${i + 1}/${pts.length}</div><div class='k'>&#10003;</div><div class='t'>${esc(pt)}</div></div>`,
        css: `${base}.c{width:${W}px;height:${H}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;padding:0 64px;box-sizing:border-box;background:linear-gradient(160deg,${primary},${cleanColor(c.secondary, "#0f172a")})}.n{font-weight:800;font-size:30px;color:rgba(255,255,255,.7);letter-spacing:2px}.k{width:120px;height:120px;border-radius:60px;background:${accent};color:${readableOn(accent)};font-size:70px;font-weight:800;display:flex;align-items:center;justify-content:center}.t{font-weight:800;font-size:68px;line-height:1.12;text-align:center;color:#fff}`,
        width: W,
        height: H,
      },
      start: s,
      length: len,
      transition: { in: "slideUp", out: "fade" },
    };
  });
  tracks.push({ clips: cutClips });

  // Headline banner at the top while the presenter opens.
  tracks.push({
    clips: [
      {
        asset: {
          type: "html5",
          html: `<div class='b'>${esc(input.plan.headline)}</div>`,
          css: `${base}.b{width:${W - 80}px;height:150px;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 28px;box-sizing:border-box;background:${primary};color:${readableOn(primary)};font-weight:800;font-size:42px;line-height:1.15;border-radius:24px}`,
          width: W - 80,
          height: 150,
        },
        start: 0,
        length: endStart,
        position: "top",
        offset: { y: -0.13 },
        transition: { in: "fade", out: "fade" },
      },
    ],
  });

  if (input.logoInk && input.logoWhite) {
    const bg = cleanColor(c.secondary, "#0f172a").replace("#", "");
    const n = parseInt(bg.length === 3 ? bg.split("").map((x) => x + x).join("") : bg.padEnd(6, "0").slice(0, 6), 16);
    const dark = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 140;
    const lw = Math.min(300, Math.round(70 * (input.logoRatio ?? 3)));
    tracks.push({ clips: [{ asset: { type: "image", src: dark ? input.logoWhite : input.logoInk }, start: 0, length: "end", position: "topLeft", offset: { x: 0.06, y: -0.04 }, fit: "contain", width: lw, height: 70 }] });
  } else if (input.logoUrl) {
    tracks.push({
      clips: [
        { asset: { type: "html5", html: "<div class='t'></div>", css: `html,body{margin:0;padding:0;width:240px;height:150px;background:transparent}.t{width:240px;height:150px;border-radius:28px;background:${input.logoTone === "light" ? "rgba(15,23,42,.92)" : "rgba(255,255,255,.94)"}}` }, width: 240, height: 150, start: 0, length: "end", position: "topLeft", offset: { x: 0.04, y: -0.024 } },
        { asset: { type: "image", src: input.logoUrl }, start: 0, length: "end", position: "topLeft", offset: { x: 0.055, y: -0.03 }, fit: "contain", width: 200, height: 110 },
      ],
    });
  }

  tracks.push({ clips: [{ asset: { type: "video", src: input.heygenUrl, volume: 1 }, start: 0, length: d, fit: "cover" }] });

  return {
    timeline: { background: "#0f172a", tracks },
    output: { format: "mp4", size: { width: W, height: H } },
  };
}

/** Sends the HeyGen clip + overlays to Shotstack. Returns the Shotstack render id. */
export async function submitPresenterCompose(input: ComposeInput): Promise<string> {
  const { spendGuard, recordSpend } = await import("@/lib/spend-guard.server");
  await spendGuard("shotstack_render");
  const env = (process.env["SHOTSTACK_ENV"] ?? "stage").trim() || "stage";
  const key = process.env["SHOTSTACK_API_KEY"]?.trim();
  if (!key) throw new Error("Video assembly is not configured (missing SHOTSTACK_API_KEY).");
  const send = (embedFont: boolean) =>
    fetch(`https://api.shotstack.io/edit/${env}/render`, {
      method: "POST",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(buildPresenterTimeline(input, embedFont)),
    });
  let res = await send(true);
  if (res.status === 413) res = await send(false);
  const text = await res.text();
  if (!res.ok) throw new Error(`Shotstack render request failed [${res.status}]: ${text.slice(0, 400)}`);
  const id = (JSON.parse(text) as { response?: { id?: string } }).response?.id;
  if (!id) throw new Error("Shotstack did not return a render id.");
  await recordSpend("shotstack_render", { units: Number(process.env["SHOTSTACK_EST_SECONDS"]) || 15, meta: "presenter" });
  return id;
}
