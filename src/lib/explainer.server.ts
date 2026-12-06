/**
 * "Explainer Pro": branded explainer videos built from a library of designed scene layouts
 * (see explainer-layouts.server.ts). The AI script writer (Groq) picks a layout per scene and fills
 * in the text; fal paints at most a couple of pictures; Shotstack adds the AI voice, the animated
 * transitions and assembles everything into one MP4 from a single timeline.
 *
 * Switch on with VIDEO_PROVIDER=shotstack. Env:
 *   SHOTSTACK_API_KEY   (required)  key of the matching environment
 *   SHOTSTACK_ENV       stage (free sandbox, watermarked) | v1 (production)   default: stage
 *   SHOTSTACK_VOICE     English voice name, e.g. Rachel (see Shotstack "AI speech generation" docs)
 *   SHOTSTACK_VOICE_HI  Hindi voice as "model:voice[:language]" (default polly-neural:Kajal:hi-IN), see languages.ts
 *   EXPLAINER_ASPECT    9:16 (720x1280, default) | 4:5 (720x900)
 *   EXPLAINER_MAX_SECONDS  hard length target, default 30. The script is fitted to this many seconds of
 *                       speech (about 2.2 words per second) so no voice line is ever cut off
 *   EXPLAINER_SCENES    number of scenes, 4-6 (default 5; each scene is one voice line)
 *   EXPLAINER_IMAGES    on (default) | off   — pictures for photo/illustration layouts
 *   EXPLAINER_MAX_IMAGES  max fal/stock pictures per video (default 2)
 *   EXPLAINER_MAX_BROLL   max stock video clips (Pixabay) per video (default 3; needs PIXABAY_API_KEY)
 *   EXPLAINER_MUSIC_URL optional public mp3 link for background music (also joins the random pool below)
 *   Music pool: every .mp3 in the content-media bucket folder music/ (upload more there; one is picked per video).
 *
 * Not live-tested against Shotstack: if it rejects a field, its exact message is shown on the video card.
 */
import { posterCopyFor, cleanColor } from "@/lib/poster.server";
import {
  LAYOUTS,
  LAYOUT_BY_ID,
  ICON_LIST,
  W,
  layoutCatalogue,
  renderScene,
  esc,
  dottedBackground,
  readableOn,
  TRANSITIONS,
  type SceneFields,
  type Theme,
  pickLook,
} from "@/lib/explainer-layouts.server";
import { NEUTRAL_LOOKS } from "@/lib/reel-looks";
import { FONT_CSS } from "@/lib/explainer-font.server";
import { HINDI_VOICE_RULES, pickVideoLanguage, voiceSpecFor, type SpokenLang } from "@/lib/languages";

export type ExplainerScene = SceneFields & {
  imageUrl?: string | null; // picture for photo / illustration layouts
  videoUrl?: string | null; // stock clip for the broll layout
  lang?: SpokenLang; // language the voice line is spoken in (English when unset)
};

export interface ExplainerInput {
  userId?: string;
  brandId?: string | null;
  item: { id: string; title?: string | null; summary?: string | null; image_prompt?: string | null };
  brandName: string;
  website: string;
  colors?: { primary?: string; secondary?: string; accent?: string } | null;
  logoUrl?: string | null; // public/signed URL
  /** Whether the logo is light or dark (from logoTone); a light logo gets a dark tile. */
  logoTone?: "light" | "dark" | null;
  /** Tight logo copies for light and dark scenes (no tile needed). */
  logoInk?: string | null;
  logoWhite?: string | null;
  logoRatio?: number;
  scenes?: ExplainerScene[]; // written + illustrated by prepareScenes()
  photoPrompt?: string | null;
  /** Spoken language of the video. English unless set; picks SHOTSTACK_VOICE_<CODE> (e.g. _HI, _MR, _TA) when that env var exists. */
  language?: SpokenLang | null;
  /** The brand's chosen voice-over voice (Brand Profile). Empty = the app-wide default. */
  voiceStyle?: string | null;
  /** Background track chosen for this video (set by submitExplainerRender). */
  musicUrl?: string | null;
  /** One ready-made voice file per scene (Sarvam). When present it replaces the Shotstack voice. */
  voiceUrls?: string[] | null;
}

let musicCache: { at: number; urls: string[] } | null = null;
/** All usable background tracks: .mp3 files in content-media/music/ plus EXPLAINER_MUSIC_URL. Cached for 10 minutes. */
async function musicPool(): Promise<string[]> {
  if (musicCache && Date.now() - musicCache.at < 10 * 60_000) return musicCache.urls;
  const urls: string[] = [];
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bucket = supabaseAdmin.storage.from("content-media");
    const { data } = await bucket.list("music", { limit: 100 });
    for (const f of data ?? []) {
      if (/\.mp3$/i.test(f.name)) urls.push(bucket.getPublicUrl(`music/${f.name}`).data.publicUrl);
    }
  } catch (e) {
    console.warn("[explainer] music list failed:", e instanceof Error ? e.message : e);
  }
  const env = process.env["EXPLAINER_MUSIC_URL"]?.trim();
  if (env && !urls.includes(env)) urls.push(env);
  musicCache = { at: Date.now(), urls };
  return urls;
}
/** Random but stable per video: the same item always gets the same track, so a retried render does not change it. */
export async function pickMusic(seed: string): Promise<string | null> {
  const pool = await musicPool();
  if (!pool.length) return null;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[h % pool.length] ?? null;
}

const H = (process.env["EXPLAINER_ASPECT"] ?? "9:16").trim() === "4:5" ? 900 : 1280;

function base(): string {
  const env = (process.env["SHOTSTACK_ENV"] ?? "stage").trim() || "stage";
  return `https://api.shotstack.io/edit/${env}`;
}
function key(): string {
  const k = process.env["SHOTSTACK_API_KEY"]?.trim();
  if (!k) throw new Error("Video assembly is not configured (missing SHOTSTACK_API_KEY).");
  return k;
}

export function explainerEnabled(): boolean {
  return (process.env["VIDEO_PROVIDER"] ?? "").trim().toLowerCase() === "shotstack";
}

/** Plain fallback script (hook, selling points, call to action) if the AI scene writer fails. */
export function explainerPlan(input: ExplainerInput) {
  const copy = posterCopyFor(input.item, { website: input.website });
  const points = copy.points.length ? copy.points : [copy.subline].filter(Boolean);
  return { headline: copy.headline, points: points.slice(0, 3), cta: copy.cta };
}

const blank = (): SceneFields => ({ layout: "hook", voice: "", title: "", sub: "", items: [], stats: [], a: [], b: [], img: "" });

function fallbackScenes(input: ExplainerInput): ExplainerScene[] {
  const plan = explainerPlan(input);
  return [
    { ...blank(), layout: "hook", voice: plan.headline, title: plan.headline },
    ...plan.points.map((p) => ({ ...blank(), layout: "statement", voice: p, title: p })),
    { ...blank(), layout: "cta_end", voice: `${plan.cta} with ${input.brandName}`, title: plan.cta },
  ];
}

const str = { type: "string" };
const SCENE_SCHEMA = {
  type: "object",
  properties: {
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          layout: str,
          voice: str,
          say: str,
          title: str,
          sub: str,
          items: {
            type: "array",
            items: { type: "object", properties: { t: str, d: str, i: str }, required: ["t", "d", "i"], additionalProperties: false },
          },
          stats: {
            type: "array",
            items: { type: "object", properties: { v: str, l: str }, required: ["v", "l"], additionalProperties: false },
          },
          a: { type: "array", items: str },
          b: { type: "array", items: str },
          img: str,
        },
        required: ["layout", "voice", "say", "title", "sub", "items", "stats", "a", "b", "img"],
        additionalProperties: false,
      },
    },
  },
  required: ["scenes"],
  additionalProperties: false,
} as const;

const PHOTO_STYLE =
  "Candid documentary photograph, natural window light, real people and real places, authentic imperfect composition, shallow depth of field, shot on a 35mm lens, no studio gloss, no illustration, no 3D render.";

function artPrompt(object: string, c: { primary: string; accent: string }) {
  return `Clean flat vector illustration of ${object}. One single centred object, simple friendly shapes, soft subtle shadow, colour palette ${c.primary} and ${c.accent} with white and light grey, plain pure white background, generous empty margin around the object. No text, no letters, no numbers, no logos, no people's faces.`;
}

/** Whole-sentence budget: the voice is never trimmed, so the SCRIPT is fitted to the time limit. */
export function maxSeconds(): number {
  const n = Number.parseInt(process.env["EXPLAINER_MAX_SECONDS"] ?? "40", 10);
  return Number.isFinite(n) && n >= 10 ? Math.min(n, 60) : 40;
}
/** What the best reels share (from a study of reference reels): used by the scene writer. */
const REEL_PLAYBOOK = `REEL PLAYBOOK (follow it, it is what makes a reel worth watching):
- Scene 1 is the hook and it is ONE specific thing: a question the viewer feels ("Stuck at 200 views?", "Monthly 10 lakh ki sale?"), a number from the brand information, or a costly mistake. Never a slogan, never "Your brand deserves...".
- Banned openers and words: Boost, Transform, Streamline, Elevate, Unlock, Supercharge, Discover, Revolutionize, Effortlessly, Seamless, unstoppable, game-changer.
- Then the story: the problem, then 2 or 3 CONCRETE steps or proof points ("Step 1: do this", a before and after, a real example), then a payoff line, then one action. Every scene shows something new about THIS brand; no scene repeats another.
- Talk like a person: contractions, short sentences, plain words. Never use internal feature names, underscores or jargon.
- Highlight ONE key word per headline, and make the on-screen words the same as the spoken words.
- End with one clear action, such as sending a message or visiting the site. Do not promise a free trial, price, or number that is not in the brand information.
- SPECIFIC BEATS GENERIC. Every scene must say something only THIS brand could say: name a real product, a real customer situation, a real step or a real number from the brand information. A line that fits any company ("Stop wasting time on manual tasks", "Simple marketing solutions", "Watch your brand grow", "Marketing should be simple and effective") is not allowed.
- Make the viewer see themselves: open with a situation they know ("Customer ka message raat 11 baje aaya, aur reply subah gaya?"), name what it costs them, then show the fix in 2 or 3 concrete steps, then one payoff and one action.
- One idea per scene. If a scene needs two sentences to explain, split it into two scenes.
- Hook formulas that work: a costly mistake ("Yeh galti 90% owners karte hain" only if the figure is in the brand information, otherwise "Yeh galti owners roz karte hain"), a number from the brand information, a before and after, or a question the viewer answers in their head.
- Closing action is a single clear ask (Comment a word, send a WhatsApp message, visit the site), said in a warm, confident voice.
- FROM 20 REFERENCE REELS (measured): something on screen changes every 2 to 3 seconds (a new card, a highlight, a stamp, a switch flipping), so never hold one static idea for more than one scene. Lists are COUNTED ("Tip 2 of 5") with the counter shown in every scene. A wrong belief is shown struck out and stamped, then the true fact. Captions come in 2 to 3 word chunks with ONE highlighted word. Prefer layouts that look like a real screen (notes, switch, reply, sticker) over plain text cards.
- The closing ask is a TOPIC keyword the viewer comments to get something useful ("Comment CHECKLIST", "Comment MENU", "Comment PRICE"), chosen from what the reel is about. It is never just the brand name.
- Voice runs continuously with short natural pauses at idea changes only. The first 3 seconds carry the hook as a spoken line AND as big text.
`;

const wordBudget = () => Math.floor(maxSeconds() * 2.2);
const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/**
 * About half of the reels end on "Comment [WORD] and follow" instead of the website button (EXPLAINER_COMMENT_CTA_SHARE,
 * default 50). The word comes from the brand's own name, so nothing is invented.
 */
export function withCommentEnding(list: ExplainerScene[], input: { brandName: string; item: { id: string } }): ExplainerScene[] {
  const share = Math.min(100, Math.max(0, Number.parseInt(process.env["EXPLAINER_COMMENT_CTA_SHARE"] ?? "50", 10) || 0));
  let h = 0;
  for (const ch of input.item.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  if (h % 100 >= share || list.length < 3) return list;
  const kw = (input.brandName.split(/\s+/)[0] ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10);
  if (kw.length < 3) return list;
  const out = [...list];
  const last = out[out.length - 1]!;
  out[out.length - 1] = { ...last, layout: "cta_end", voice: `Comment ${kw} and follow ${input.brandName} for more.`, title: `Comment **${kw}**`, sub: `Follow ${input.brandName} for more`, btn: `Comment ${kw}` };
  return out;
}

/** Ending styles. Each is one complete spoken line plus the button, so reels of one brand do not all end the same way. */
const ENDINGS: Array<(brand: string, site: string, kw: string) => { voice: string; title: string; sub: string; btn: string }> = [
  (b, _s, kw) => ({ voice: `Comment ${kw} and we will send you the details.`, title: `Comment **${kw}**`, sub: `We reply to every comment`, btn: `Comment ${kw}` }),
  (b) => ({ voice: `Save this reel so you can find it when you need it.`, title: `**Save** this for later`, sub: `From ${b}`, btn: `Save this reel` }),
  (b) => ({ voice: `Send this to someone who needs it today.`, title: `**Share** with a friend`, sub: `They will thank you`, btn: `Send to a friend` }),
  (b, site) => ({ voice: site ? `See it for yourself at ${site.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}.` : `See it for yourself, link in our bio.`, title: `See it **yourself**`, sub: site ? site.replace(/^https?:\/\//, "").replace(/\/.*$/, "") : "Link in bio", btn: site ? "Visit our website" : "Link in bio" }),
  (b) => ({ voice: `Follow ${b} for one useful idea every week.`, title: `Follow **${b}**`, sub: `One useful idea every week`, btn: `Follow` }),
  () => ({ voice: `Which one would you try first? Tell us in the comments.`, title: `Which one is **yours**?`, sub: `Tell us in the comments`, btn: `Tell us below` }),
];

/**
 * Closing scene for English reels: one of several different calls to action, chosen from the item id so the reels of a
 * brand end in different ways. The comment keyword comes from the reel's own topic. Hindi reels keep the closing scene
 * the writer made in Hindi.
 */
export function variedEnding(list: ExplainerScene[], input: { brandName: string; website?: string | null; item: { id: string; title?: string | null } }): ExplainerScene[] {
  if (list.length < 3 || list[0]?.lang === "hi") return list;
  let h = 0;
  for (const ch of input.item.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const topic = (input.item.title ?? "").split(/\s+/).map((w) => w.replace(/[^A-Za-z0-9]/g, "")).find((w) => w.length >= 4 && !/^(this|that|with|your|from|what|when|best|how|why)$/i.test(w));
  const kw = (topic ?? input.brandName.split(/\s+/)[0] ?? "").toUpperCase().slice(0, 10);
  if (kw.length < 3) return list;
  const pick = ENDINGS[h % ENDINGS.length]!(input.brandName, input.website ?? "", kw);
  const out = [...list];
  out[out.length - 1] = { ...out[out.length - 1]!, layout: "cta_end", ...pick };
  return out;
}

/** Drops the longest middle scenes until the spoken words fit the time limit. Keeps first and last. */
function fitToBudget(list: ExplainerScene[]): ExplainerScene[] {
  const out = [...list];
  const total = () => out.reduce((n, sc) => n + wordCount(sc.voice), 0);
  while (total() > wordBudget() && out.length > 3) {
    let worst = 1;
    for (let i = 1; i < out.length - 1; i++) if (wordCount(out[i]!.voice) > wordCount(out[worst]!.voice)) worst = i;
    out.splice(worst, 1);
  }
  return out;
}

/** The embedded font is Latin only and the voice is English: drop any stray foreign-script characters a model may emit. */
const clean = (t: unknown): string =>
  String(t ?? "")
    .replace(/[^\u0000-\u024F\u2010-\u2027\u20AC\u20B9]/g, "")
    .replace(/_/g, " ") // internal names such as "Write_interfaces" must never reach the screen
    .replace(/\s{2,}/g, " ")
    .trim();

/** Abbreviations a voice reads wrongly ("Co" as the letters "co") become the full spoken word. On-screen text is not changed. */
export function speakable(text: string): string {
  // "Co." at the very end of a sentence keeps its full stop; in the middle the abbreviation's dot is dropped.
  const word = (re: RegExp, full: string) => (t: string) =>
    t.replace(re, (m: string, offset: number, all: string) => (m.endsWith(".") && /^\s*$/.test(all.slice(offset + m.length)) ? `${full}.` : full));
  return [
    word(/\bPvt\.?\s*Ltd\.?/gi, "Private Limited"),
    word(/\bLtd\b\.?/gi, "Limited"),
    word(/\bCo\b\.?/g, "Company"),
    word(/\bInc\b\.?/g, "Incorporated"),
    word(/\bMfg\b\.?/gi, "Manufacturing"),
  ]
    .reduce((t, fn) => fn(t), text)
    .replace(/\s&\s/g, " and ")
    .replace(/\s{2,}/g, " ");
}

/** Hindi voice lines keep Devanagari; every other text field is Latin only (the embedded font). */
const cleanVoice = (t: unknown, lang: SpokenLang): string =>
  lang === "hi"
    ? String(t ?? "").replace(/[^\u0000-\u024F\u0900-\u097F\u2010-\u2027\u20AC\u20B9]/g, "").replace(/\s{2,}/g, " ").trim()
    : clean(t);

const strList = (x: unknown): string[] => (Array.isArray(x) ? x.map((v) => String(v ?? "").trim()).filter(Boolean) : []);

/** Cleans one scene returned by the AI so every layout always gets safe, complete fields. */
function normaliseScene(raw: Record<string, unknown>, lang: SpokenLang = "en"): ExplainerScene | null {
  const voice = speakable(cleanVoice(raw["voice"], lang).replace(/\*+/g, "").replace(/\s{2,}/g, " ").trim()); // plain words only: it is spoken and captioned
  if (!voice) return null;
  const layoutId = LAYOUT_BY_ID.has(String(raw["layout"])) ? String(raw["layout"]) : "hook";
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  return {
    layout: layoutId,
    voice,
    title: clean(raw["title"]),
    sub: clean(raw["sub"]),
    items: arr(raw["items"])
      .map((x) => ({ t: clean(x["t"]), d: clean(x["d"]), i: String(x["i"] ?? "spark").trim().toLowerCase() }))
      .filter((x) => x.t),
    stats: arr(raw["stats"])
      .map((x) => ({ v: String(x["v"] ?? "").trim(), l: String(x["l"] ?? "").trim() }))
      .filter((x) => x.v),
    a: strList(raw["a"]).map(clean).filter(Boolean),
    b: strList(raw["b"]).map(clean).filter(Boolean),
    img: clean(raw["img"]),
    ...(lang === "hi" ? { lang, say: clean(raw["say"]).replace(/\*+/g, "").replace(/[^\u0000-\u024F\u2010-\u2027\u20B9]/g, "").replace(/\s{2,}/g, " ").trim() } : {}),
  };
}

/** When stock footage is configured, every video gets at least one real-footage scene. */
function ensureBroll(list: ExplainerScene[], maxBroll: number, input?: ExplainerInput): ExplainerScene[] {
  if (maxBroll < 1 || !(process.env["PIXABAY_API_KEY"]?.trim() || process.env["PEXELS_API_KEY"]?.trim()) || (process.env["STOCK_MEDIA"] ?? "on").trim().toLowerCase() === "off") return list;
  if (maxBroll <= 0 || list.some((sc) => sc.layout === "broll")) return list;
  const out = [...list];
  // the first plain headline or statement scene after the opener
  const at = out.findIndex((sc, i) => i > 0 && i < out.length - 1 && (sc.layout === "hook" || sc.layout === "statement") && sc.title);
  if (at < 0) {
    // nothing plain to convert: add a short real-life scene right after the opener
    const line = clean(input?.item.summary ?? "").split(/(?<=[.!?])\s/)[0]?.split(/\s+/).slice(0, 11).join(" ").replace(/[.!?]+$/, "") ?? "";
    const idea = clean(input?.item.title ?? "") || clean(input?.brandName ?? "");
    if (!line || !idea || out.length < 2) return out;
    out.splice(1, 0, { ...blank(), layout: "broll", voice: `${line}.`, title: line, img: idea });
    return out;
  }
  const idea = out[at]!.img || out[at]!.title.replace(/\*\*/g, "");
  out[at] = { ...out[at]!, layout: "broll", img: idea };
  return out;
}

/** Enforces: valid layout, no repeats back to back, a cap on pictures, and a closing call to action. */
function arrange(list: ExplainerScene[], maxImages: number, maxBroll: number): ExplainerScene[] {
  let images = 0;
  let broll = 0;
  const out: ExplainerScene[] = [];
  list.forEach((sc, i) => {
    const isLast = i === list.length - 1;
    let layout = LAYOUT_BY_ID.get(sc.layout) ?? LAYOUT_BY_ID.get("hook")!;
    if (isLast) layout = LAYOUT_BY_ID.get("cta_end")!;
    else if (layout.id === "cta_end" || !layout.ok(sc)) layout = LAYOUT_BY_ID.get("hook")!;
    if (layout.image === "video") {
      if (broll >= maxBroll || !sc.img) layout = LAYOUT_BY_ID.get("hook")!;
      else broll += 1;
    } else if (layout.image) {
      if (images >= maxImages || !sc.img) layout = LAYOUT_BY_ID.get("hook")!;
      else images += 1;
    }
    if (out.length && out[out.length - 1]!.layout === layout.id && !isLast) layout = LAYOUT_BY_ID.get("statement")!;
    out.push({ ...sc, layout: layout.id });
  });
  return out;
}

type Admin = import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>;

/** Library: the opening lines of this brand's recent videos, so the next one does not repeat them. */
async function recentHooks(admin: Admin, input: ExplainerInput): Promise<string> {
  if (!input.userId) return "";
  try {
    let q = (admin as unknown as import("@supabase/supabase-js").SupabaseClient)
      .from("brand_scripts")
      .select("hook")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: false })
      .limit(6);
    q = input.brandId ? q.eq("brand_id", input.brandId) : q.is("brand_id", null);
    const { data } = await q;
    return (data ?? []).map((r: { hook: string | null }) => `"${(r.hook ?? "").slice(0, 60)}"`).filter((x: string) => x.length > 2).join("; ");
  } catch {
    return "";
  }
}

/**
 * The brand brain's plan for this video (content pillar, hook style, scene recipe), read from the item.
 * Returns "" when there is none (older items, or the migration is not run yet), so nothing changes.
 */
/**
 * Learning loop: the titles of this brand's own best-scoring posts (editor score 8 or more), so the next reel
 * aims at the level that already worked. Returns "" when there are none yet. Never throws.
 */
async function bestPast(admin: Admin, input: ExplainerInput): Promise<string> {
  try {
    if (!input.userId) return "";
    let q = (admin as unknown as import("@supabase/supabase-js").SupabaseClient)
      .from("content_items")
      .select("title, style_meta")
      .eq("user_id", input.userId)
      .neq("id", input.item.id)
      .order("created_at", { ascending: false })
      .limit(60);
    q = input.brandId ? q.eq("brand_id", input.brandId) : q.is("brand_id", null);
    const { data } = await q;
    const top = ((data ?? []) as Array<{ title: string | null; style_meta: { q?: { score?: number } } | null }>)
      .filter((r) => (r.style_meta?.q?.score ?? 0) >= 8 && r.title)
      .slice(0, 3)
      .map((r) => `"${String(r.title).slice(0, 70)}"`);
    return top.length ? `This brand's best posts so far were titled: ${top.join("; ")}. Match that level of specificity, never copy their words.\n` : "";
  } catch {
    return "";
  }
}

async function styleDirection(admin: Admin, input: ExplainerInput): Promise<string> {
  try {
    const { data } = await (admin as unknown as import("@supabase/supabase-js").SupabaseClient)
      .from("content_items")
      .select("style_meta")
      .eq("id", input.item.id)
      .maybeSingle();
    const meta = (data as { style_meta?: { pillar?: string; hook?: string; recipe?: string } | null } | null)?.style_meta;
    if (!meta) return "";
    const { REEL_RECIPES, HOOK_STYLES } = await import("@/lib/variety.server");
    const recipe = REEL_RECIPES.find((r) => r.id === meta.recipe);
    const hook = HOOK_STYLES.find((h) => h.id === meta.hook);
    const lines = [
      meta.pillar ? `Content pillar for this video: ${meta.pillar}.` : "",
      hook ? `Hook style: ${hook.id} (${hook.how}).` : "",
      recipe
        ? `Scene idea for inspiration only: ${recipe.order} (${recipe.note}). You are the director: compose the scene sequence yourself from the layouts listed, choosing the layout for each scene by what that moment needs. Do not copy the idea literally. Use at least 3 different layout families, put one real-screen scene (notes, switch, reply, sticker, phone) in when the content allows, and never use the same layout twice in a row.`
        : "",
    ].filter(Boolean);
    return lines.length ? `${lines.join("\n")}\n` : "";
  } catch {
    return "";
  }
}

/** Library: keeps every script (layouts, lines, length) so the library grows with each video. Never throws. */
async function saveScript(admin: Admin, input: ExplainerInput, scenes: ExplainerScene[]) {
  if (!input.userId) return;
  try {
    const words = scenes.reduce((n, sc) => n + wordCount(sc.voice), 0);
    await (admin as unknown as import("@supabase/supabase-js").SupabaseClient).from("brand_scripts").insert({
      user_id: input.userId,
      brand_id: input.brandId ?? null,
      content_item_id: input.item.id,
      hook: scenes[0]?.voice ?? null,
      layouts: scenes.map((sc) => sc.layout),
      scenes: scenes.map((sc) => ({ layout: sc.layout, voice: sc.voice, title: sc.title, sub: sc.sub, items: sc.items, stats: sc.stats, a: sc.a, b: sc.b, img: sc.img })),
      total_words: words,
      est_seconds: Math.round(words / 2.2),
    });
  } catch (error) {
    console.error("[explainer] could not save script to the library", error);
  }
}

/**
 * Writes the scene-by-scene script (voice line + chosen layout + that layout's fields), then paints
 * the few pictures the chosen layouts need (reusing the media library first) and stores them so
 * Shotstack can fetch them. Never throws: falls back to a plain script without pictures.
 */
/** Asks whether a stock clip (by its own tags) would look right in this brand's video. Fails closed on a clear "no", open on errors. */
async function clipFits(brand: unknown, idea: string, tags: string): Promise<boolean> {
  try {
    const { chatJSON } = await import("@/lib/ai.server");
    const { brandContext } = await import("@/lib/content.server");
    const out = await chatJSON<{ fits?: boolean }>(
      "You check stock footage for a brand's social video. Answer fits=true only if a clip with these tags would clearly look right for THIS business and this scene: it shows what the business really sells, does or serves, or a setting its customers are really in. Animals, scenery, generic lifestyle or office shots that have nothing to do with the business are fits=false. For a software, service or marketing business, a clip fits when it shows the people it helps in a real working moment that matches the scene idea (a small-business owner at a laptop or phone, a shop or cafe counter, a team planning at a desk, someone finishing work calmly). Animals, scenery, landmarks, children, medical or industrial shots and anything unrelated to running a small business are fits=false.",
      `${brandContext(brand as never)}\nScene idea: ${idea}\nClip tags: ${tags || "(none)"}\nDoes it fit?`,
      { type: "object", properties: { fits: { type: "boolean" } }, required: ["fits"], additionalProperties: false } as never,
    );
    return out.fits !== false;
  } catch {
    return true;
  }
}

export async function prepareScenes(
  admin: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>,
  input: ExplainerInput,
  brand: unknown,
  videoScript: string,
): Promise<ExplainerScene[]> {
  const fallback = fallbackScenes(input);
  const lang: SpokenLang = input.language === "hi" ? "hi" : "en";
  let scenes: ExplainerScene[] = fallback;
  const maxImages = Math.max(0, Number.parseInt(process.env["EXPLAINER_MAX_IMAGES"] ?? "2", 10) || 0);
  const count = Math.min(10, Math.max(4, Number.parseInt(process.env["EXPLAINER_SCENES"] ?? "9", 10) || 9));
  const perScene = Math.max(7, Math.min(13, Math.round(wordBudget() / count) + 2));
  const softwareBrand = /\b(software|saas|app|platform|ai|automation|dashboard|copilot|tool)\b/i.test(
    `${String((brand as Record<string, unknown> | null)?.["business_name"] ?? "")} ${String((brand as Record<string, unknown> | null)?.["products_services"] ?? "")} ${String((brand as Record<string, unknown> | null)?.["description"] ?? "")}`,
  );
  // A software brand has nothing filmable: stock footage of strangers in corridors says nothing about it, so its
  // videos show the product through screens, steps and numbers instead.
  // Footage of the PEOPLE a software brand helps (owners at a laptop, a cafe counter) still makes a reel feel real,
  // so software brands get a smaller footage allowance instead of none (EXPLAINER_SOFTWARE_BROLL, default 3).
  const maxBroll = softwareBrand
    ? Math.max(0, Number.parseInt(process.env["EXPLAINER_SOFTWARE_BROLL"] ?? "3", 10) || 0)
    : Math.max(0, Number.parseInt(process.env["EXPLAINER_MAX_BROLL"] ?? "3", 10) || 0);
  const budget = wordBudget();
  const recent = await recentHooks(admin, input);
  // The brand's own playbook says what suits its industry: hook patterns, what to show on screen, which looks to use.
  const pb = await (await import("@/lib/playbook.server")).ensurePlaybook(admin as never, brand as never).catch(() => null);
  const industry = pb
    ? `${pb.hook_formulas.length ? `Hook patterns that work in this brand's industry (use one for scene 1, adapted to the brand's real facts): ${pb.hook_formulas.join(" | ")}\n` : ""}${pb.show_with.length ? `Best things to show on screen for this business: ${pb.show_with.join(", ")}. Choose layouts that show these.\n` : ""}`
    : "";
  const direction = (await styleDirection(admin, input)) + (await bestPast(admin, input)) + industry;
  const colors = { primary: cleanColor(input.colors?.primary, "#4f46e5"), accent: cleanColor(input.colors?.accent, "#f59e0b") };

  // The Growth Plan decided this piece's funnel stage and topic; the reel must be written for them.
  let funnel = "";
  try {
    const { data: sm } = await admin.from("content_items").select("style_meta" as never).eq("id", input.item.id).maybeSingle();
    const meta = ((sm as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
    const stage = typeof meta["growth_stage"] === "string" ? String(meta["growth_stage"]) : "";
    const { STAGE_INFO } = await import("@/lib/growth-plan");
    const info = (STAGE_INFO as Record<string, { label: string; job: string; cta: string }>)[stage];
    if (info) funnel = `Funnel stage for this video: ${info.label}. ${info.job} Next step to end on: ${info.cta}${meta["growth_topic"] ? `\nTopic to build the video around: ${String(meta["growth_topic"])}` : ""}\nNever state how many features, templates or content types the product has unless that exact number is in the brand information.\n`;
  } catch { /* the video is still written without it */ }
  try {
    const [{ chatJSON, writerChatOptions }, { brandContext }] = await Promise.all([import("@/lib/ai.server"), import("@/lib/content.server")]);
    const plan = explainerPlan(input);
    const ask = (feedback: string) => chatJSON<{ scenes?: Record<string, unknown>[] }>(
      `You direct short vertical explainer videos that sell one specific brand, in the style of polished social-media motion graphics. Plain, human, specific. Never invent prices, numbers, awards, statistics, customers, testimonials or ratings that are not in the brand information. ${lang === "hi" ? "Spoken voice lines are in Hindi; all on-screen text is plain English." : "Write every word, spoken lines and on-screen text, in plain English only. Never mix in Hindi or any other language, not even one word."}`,
      `${brandContext(brand as never)}

${lang === "hi" ? HINDI_VOICE_RULES + "\n\n" : ""}Topic of this video: ${input.item.title ?? ""}
Summary: ${input.item.summary ?? ""}
Draft script: ${videoScript}
Selling points to use: ${plan.points.join(" | ")}
Call to action: ${plan.cta}
Brand website: ${input.website}
${funnel}
The whole video must be ${maxSeconds()} seconds or less when spoken aloud. That means the TOTAL of all "voice" lines is at most ${budget} words and every voice line is a COMPLETE sentence of at most ${perScene} words (never a fragment that depends on the next line).
${recent ? `Recent videos for this brand already used these hooks, so open differently: ${recent}\n` : ""}${direction}${REEL_PLAYBOOK}
Write exactly ${count} scenes. Scene 1 is a hook that stops the scroll: its voice is at most 8 words and puts the strongest claim FIRST (a number from the brand information, a sharp question, or a costly mistake the audience makes); its title is at most 6 words with the same words. Show the product in use at least once with a phone_post, phone_chat, phone_notify or dashboard layout, and never put a number on screen that is not in the brand information. Keep scenes short and fast: each scene teaches ONE thing and the next one adds something new. The middle scenes each teach ONE concrete thing about THIS brand using its own products, services and words. The last scene is the call to action naming ${input.brandName} (layout "cta_end").

Each scene is one screen. Choose the layout that best SHOWS the idea, vary them (never the same layout twice in a row, mix text, list, phone and comparison screens). Layouts:
${layoutCatalogue()}
- cta_end: last scene only (title = the action line, sub = short reassurance).

For every scene return ALL of these fields (use "" or [] when a field is not used by the chosen layout):
- "layout": one of the layout ids above
- "voice": what the voice says, ONE complete spoken sentence, max 13 words, conversational
- "say": ${lang === "hi" ? "the same sentence in Roman-script Hinglish (see the Hindi rules above)" : '"" (leave empty)'}
- "title": the on-screen headline, max 8 words, same key words as the voice line (wrap ONE key word in **double stars**)
- "sub": the extra line the layout needs (see layout), max 14 words
- "items": [{"t":"short title","d":"one short line","i":"icon"}] icons: ${ICON_LIST}
- "stats": [{"v":"number","l":"label"}] ONLY if the number appears in the brand information
- "a" / "b": short points for compare layouts
- "img": a concrete picture or stock-clip idea ONLY for photo_hero, split_photo, illustration or broll; otherwise ""

Use at most ${maxImages} picture layouts. Use between ${maxBroll > 0 ? 1 : 0} and ${maxBroll} "broll" (stock video) layouts: at least one scene must be "broll" when the brand can be shown through real life. Choose "broll" for scenes where real life, people at work, shops, customers or results make the brand's positioning message feel real, and give "img" as a concrete, filmable stock-footage search of 2 to 4 plain words that describe what the camera sees. It must contain at least one word that names THIS brand's own product, material or craft (brass, diya, pottery, saree, coffee, dental) plus what the camera sees, and show its own products, craft, customers or setting (for a brass handicraft store: "brass diya lamp", "artisan hands metalwork", "festival lamps lit"; for a cafe: "barista pouring coffee"; for a clinic: "doctor patient consultation"), never a generic office, family or lifestyle scene that has nothing to do with what the brand sells. Never use the headline, abstract ideas, landmarks, places or temples, a person's name or a brand. Do not add contact details that are not in the brand information.${softwareBrand ? `
This brand is software, so its footage shows the PEOPLE it helps, never the product itself: a small-business owner at a laptop, a cafe or shop owner checking a phone, a team planning at a desk, a founder finishing work early and relaxing. For software, "img" is 2 to 4 plain words for that (for example "shop owner laptop", "cafe owner phone", "team planning desk"); the rule about naming the brand's own product does not apply. Use footage for the hook or problem scene and for the payoff scene, and use product, list and number layouts for the middle.` : ""}
${feedback}Return JSON: {"scenes":[...]}`,
      SCENE_SCHEMA as unknown as Record<string, unknown>,
      writerChatOptions(),
    );
    // Gate: a script full of stock phrases gets one rewrite with the exact complaints; the better draft is kept.
    let out = await ask("");
    try {
      const { genericScenes, brandWordsOf, gateFeedback } = await import("@/lib/reel-gate");
      const bw = brandWordsOf(`${input.brandName} ${brandContext(brand as never)}`);
      const first = genericScenes(out.scenes ?? [], bw);
      if (first.length) {
        console.log(`[explainer] generic script, retrying: ${first.map((f) => `${f.index + 1}:${f.why}`).join("; ")}`);
        const again = await ask(gateFeedback(first, out.scenes ?? []));
        if (genericScenes(again.scenes ?? [], bw).length < first.length) out = again;
      }
    } catch (error) {
      console.error("[explainer] script gate skipped:", error);
    }
    // Never keep a number the brand did not give us (the model sometimes invents statistics).
    const facts = brandContext(brand as never).replace(/[,\s]/g, "").toLowerCase();
    const numbersOk = (text: string) =>
      (text.match(/\d+(?:\.\d+)?/g) ?? []).every((n) => facts.includes(n));
    const good = (out.scenes ?? [])
      .map((r) => normaliseScene(r, lang))
      .filter((x): x is ExplainerScene => Boolean(x))
      .map((sc) => ({ ...sc, stats: sc.stats.filter((st) => numbersOk(st.v)) }))
      .filter((sc) => !/\d\s?%/.test(`${sc.voice} ${sc.title} ${sc.sub}`) || numbersOk(`${sc.voice} ${sc.title} ${sc.sub}`))
      .slice(0, 10);
    if (good.length >= 4) scenes = fitToBudget(lang === "hi" ? arrange(good, maxImages, maxBroll) : ensureBroll(arrange(good, maxImages, maxBroll), maxBroll, input));
  } catch (error) {
    console.error("[explainer] scene writer failed, using plain script:", error);
  }

  scenes = variedEnding(scenes, input);

  const imagesOff = (process.env["EXPLAINER_IMAGES"] ?? "on").toLowerCase() === "off";
  try {
    const { generateImageBytes } = await import("@/lib/ai.server");
    const { reuseOrGenerate } = await import("@/lib/media-library.server");
    const { stockVideo, stockPhotoBytes, brandPhotoBytes } = await import("@/lib/stock-media.server");
    const ownUsed = new Set<string>();
    const ownShare = Math.max(0, Math.min(100, Number(process.env["OWN_PHOTO_SHARE"] ?? 70) || 70));
    const withTimeout = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("image timeout")), ms))]);

    // 1) stock video clips (one after another so two scenes never pick the same clip)
    if (input.userId) {
      const used = new Set<string>();
      for (const sc of scenes) {
        if (LAYOUT_BY_ID.get(sc.layout)?.image !== "video" || !sc.img) continue;
        const ai = await import("@/lib/ai-clips.server");
        const aiCtx = { userId: input.userId, brandId: input.brandId ?? null, idea: sc.img, brand: brand as never };
        // 1) a clip this brand already owns (AI-made earlier), 2) free stock that fits, 3) one new AI clip, 4) a designed scene.
        const owned = await ai.storedAiClip(admin as never, aiCtx, used);
        if (owned) { sc.videoUrl = owned.url; continue; }
        const clip = await stockVideo(admin as never, { userId: input.userId, brandId: input.brandId ?? null, idea: sc.img, exclude: used });
        // A clip is used only when it really fits this brand and scene. Otherwise the scene becomes a designed
        // statement scene: no footage beats footage that says nothing (or something wrong) about the brand.
        if (clip && !(await clipFits(brand, sc.img, clip.tags ?? ""))) {
          console.log(`[explainer] clip rejected for "${sc.img}" (tags: ${clip.tags ?? "none"})`);
          sc.videoUrl = null;
          sc.layout = "statement";
        } else sc.videoUrl = clip?.url ?? null;
        if (!sc.videoUrl) {
          const made = await ai.makeAiClip(admin as never, aiCtx, used);
          if (made) { sc.videoUrl = made.url; sc.layout = "broll"; }
        }
      }
    }

    // 2a) the brand's own uploaded photos come first for photo scenes: the real product and place beat stock
    const ownMap = new Map<number, Uint8Array>();
    if (input.userId && input.brandId && ownShare > 0) {
      for (let idx = 0; idx < scenes.length; idx++) {
        const sc = scenes[idx]!;
        if (LAYOUT_BY_ID.get(sc.layout)?.image !== "photo" || !sc.img) continue;
        if ((idx * 37 + sc.img.length * 11) % 100 >= ownShare) continue;
        const own = await brandPhotoBytes(admin as never, { userId: input.userId, brandId: input.brandId, seed: `${input.item.id}|${idx}`, used: ownUsed });
        if (own) ownMap.set(idx, own);
      }
    }

    // 2b) photos (free Pixabay photo first, fal only if none fits) and illustrations (fal)
    const made = await Promise.allSettled(
      scenes.map(async (sc, idx) => {
        const kind = LAYOUT_BY_ID.get(sc.layout)?.image;
        if (!kind || kind === "video" || !sc.img) return null;
        if (ownMap.has(idx)) return { bytes: ownMap.get(idx)! };
        const aspect = kind === "photo" ? "9:16" : "1:1";
        const prompt =
          kind === "photo"
            ? `${PHOTO_STYLE} ${sc.img}. Vertical 9:16 composition with calm empty space in the lower third. No text, no letters, no logos.`
            : artPrompt(sc.img, colors);
        const make = async () => {
          if (kind === "photo") {
            const free = await stockPhotoBytes(sc.img);
            if (free) return free;
          }
          if (imagesOff) throw new Error("EXPLAINER_IMAGES is off");
          return withTimeout(generateImageBytes(prompt, aspect), 40_000);
        };
        if (!input.userId) return { bytes: await make() };
        // The brand's stored photos come first; live search and paid images only when it has none.
        if (kind === "photo") {
          const ml = await import("@/lib/media-library.server");
          if (ml.libraryFirst()) {
            const stored = await ml.storedPhotoOnly(admin as never, { userId: input.userId, brandId: input.brandId ?? null, kind: "photo", aspect, text: `${sc.img} ${input.brandName}` });
            if (stored) return { bytes: stored };
          }
        }
        return reuseOrGenerate(
          admin as never,
          { userId: input.userId, brandId: input.brandId ?? null, kind: kind === "photo" ? "photo" : "art", aspect, text: `${sc.img} ${input.brandName}` },
          make,
        );
      }),
    );
    for (let i = 0; i < scenes.length; i++) {
      const r = made[i];
      if (r.status !== "fulfilled") {
        console.error("[explainer] scene image failed:", (r as PromiseRejectedResult).reason);
        continue;
      }
      if (!r.value) continue;
      const path = `explainer/${input.item.id}/scene-${i + 1}.png`;
      const up = await admin.storage.from("content-media").upload(path, r.value.bytes, { contentType: "image/png", upsert: true });
      if (up.error) continue;
      const { data } = await admin.storage.from("content-media").createSignedUrl(path, 60 * 60 * 6);
      scenes[i]!.imageUrl = data?.signedUrl ?? null;
    }
  } catch (error) {
    console.error("[explainer] scene media failed:", error);
  }

  // A picture layout whose picture or clip could not be found becomes a plain headline scene
  // (white text over nothing would be unreadable).
  for (const sc of scenes) {
    const needs = LAYOUT_BY_ID.get(sc.layout)?.image;
    if (needs && !sc.imageUrl && !sc.videoUrl) sc.layout = "hook";
  }
  const look = pickLook(input.item.id, pb?.reel_looks?.length ? [...new Set([...pb.reel_looks, ...NEUTRAL_LOOKS])] : undefined);
  for (const sc of scenes) sc.look = look;
  await saveScript(admin, input, scenes);
  return scenes;
}

export function buildTimeline(input: ExplainerInput, embedFont = true) {
  const c = input.colors ?? {};
  const primary = cleanColor(c.primary, "#4f46e5");
  const secondary = cleanColor(c.secondary, "#0f172a");
  const accent = cleanColor(c.accent, "#f59e0b");
  const plan = explainerPlan(input);
  const T: Theme = {
    primary,
    secondary,
    accent,
    onAccent: readableOn(accent),
    onPrimary: readableOn(primary),
    brand: input.brandName,
    website: input.website,
    cta: plan.cta,
    hasLogo: Boolean(input.logoUrl),
    H,
    embedFont,
  };
  const scenes = input.scenes && input.scenes.length >= 3 ? input.scenes : fallbackScenes(input);
  T.look = (scenes[0]?.look as import("@/lib/reel-looks").Look | undefined) ?? pickLook(input.item?.id ?? input.brandName);
  const last = scenes.length - 1;
  const spoken: SpokenLang = scenes[0]?.lang === "hi" ? "hi" : "en";
  const spec = voiceSpecFor(spoken, input.voiceStyle);
  // English needs SHOTSTACK_VOICE to be set (silent otherwise); Hindi always has a default native voice
  const synced = spoken === "hi" || Boolean(spec.voice); // with a voice, every scene lasts exactly as long as its voice line
  const FIXED = Math.min(5, Math.floor((maxSeconds() / scenes.length) * 10) / 10); // silent mode: still within the limit
  const timing = (i: number) => (synced ? { start: `alias://v${i}`, length: `alias://v${i}` } : { start: i * FIXED, length: FIXED });

  const sceneClips: unknown[] = [];
  const imageClips: unknown[] = [];
  const cardClips: unknown[] = [];
  const logoClips: unknown[] = [];
  scenes.forEach((sc, i) => {
    const rendered = renderScene(sc, T, i, scenes.length, i === last);
    if (input.logoInk && input.logoWhite) {
      // the wordmark itself, dark on light scenes and white on dark ones, evenly sized (no tile)
      const lh = 66;
      const lw = Math.min(280, Math.round(lh * (input.logoRatio ?? 3)));
      logoClips.push({ asset: { type: "image", src: rendered.layout.dark ? input.logoWhite : input.logoInk }, ...timing(i), position: "topLeft", offset: { x: 0.06, y: -0.04 }, fit: "contain", width: lw, height: lh });
    }
    const transition = i === last ? { in: TRANSITIONS[i % TRANSITIONS.length], out: "fade" } : { in: TRANSITIONS[i % TRANSITIONS.length] };
    sceneClips.push({ asset: rendered.asset, ...timing(i), width: W, height: H, transition });
    if (rendered.layout.id === "broll" && sc.videoUrl) {
      imageClips.push({
        asset: { type: "video", src: sc.videoUrl, volume: 0 },
        ...timing(i),
        fit: "crop",
        width: W,
        height: H,
        position: "center",
      });
    } else if (rendered.layout.image && sc.imageUrl) {
      if (rendered.layout.id === "illustration") {
        const side = Math.round(Math.min(W * 0.72, H * 0.4));
        cardClips.push({
          asset: {
            type: "html5",
            html: "<div class='c'></div>",
            css: `html,body{margin:0;padding:0;width:${side}px;height:${side}px;overflow:hidden}.c{width:${side}px;height:${side}px;border-radius:44px;background:#fff;box-shadow:0 18px 50px rgba(15,23,42,.14)}`,
          },
          width: side,
          height: side,
          ...timing(i),
          position: "center",
          offset: { y: -0.02 },
        });
        imageClips.push({
          asset: { type: "image", src: sc.imageUrl },
          ...timing(i),
          fit: "contain",
          width: Math.round(side * 0.82),
          height: Math.round(side * 0.82),
          position: "center",
          offset: { y: -0.02 },
          transition: { in: "zoom", out: "fade" },
        });
      } else if (rendered.layout.id === "split_photo") {
        imageClips.push({
          asset: { type: "image", src: sc.imageUrl },
          ...timing(i),
          fit: "crop",
          width: W,
          height: Math.round(H * 0.56),
          position: "top",
          effect: "zoomIn",
        });
      } else {
        imageClips.push({ asset: { type: "image", src: sc.imageUrl }, ...timing(i), fit: "crop", effect: "zoomIn", transition: { in: "fade", out: "fade" } });
      }
    }
  });

  // Optional captions: the spoken line shown as a clean English subtitle near the bottom
  // (EXPLAINER_CAPTIONS=on), for people watching with the sound off.
  const captionClips: unknown[] = [];
  if (false) {
    const capH = 230;
    scenes.forEach((sc, i) => {
      const line = String(sc.voice ?? "").replace(/\*+/g, "").trim();
      if (!line || i === last) return; // the closing call-to-action screen already carries its own words
      captionClips.push({
        asset: {
          type: "html5",
          html: `<div class='w'><div class='cap'>${esc(line)}</div></div>`,
          css: `${embedFont ? FONT_CSS : ""}html,body{margin:0;padding:0;width:${W}px;height:${capH}px;overflow:hidden;background:transparent}.w{width:${W}px;height:${capH}px;display:flex;align-items:center;justify-content:center;padding:0 48px}.cap{font-family:'Montserrat',Arial,Helvetica,sans-serif;font-weight:700;font-size:38px;line-height:1.3;text-align:center;color:#fff;background:rgba(15,23,42,.82);padding:16px 26px;border-radius:22px}`,
        },
        width: W,
        height: capH,
        ...timing(i),
        position: "bottom",
        offset: { y: 0.05 },
        transition: { in: "fade", out: "fade" },
      });
    });
  }

  const tracks: unknown[] = [];
  if (synced) {
    tracks.push({
      clips: scenes.map((sc, i) => ({
        asset: input.voiceUrls && input.voiceUrls[i]
          ? { type: "audio", src: input.voiceUrls[i] }
          : { type: "audio", prompt: sc.voice, model: spec.model, options: { ...(spec.voice ? { voice: spec.voice } : {}), ...(spec.language ? { language: spec.language } : {}) } },
        start: "auto",
        length: "auto",
        alias: `v${i}`,
      })),
    });
  }
  if (logoClips.length) tracks.push({ clips: logoClips });
  else if (input.logoUrl) {
    tracks.push({
      clips: [
        // a soft white tile behind the logo so it reads on any scene colour, then the logo itself at a size people can see
        { asset: { type: "html5", html: "<div class='t'></div>", css: `html,body{margin:0;padding:0;width:240px;height:150px;background:transparent}.t{width:240px;height:150px;border-radius:28px;background:${input.logoTone === "light" ? "rgba(15,23,42,.92)" : "rgba(255,255,255,.94)"}}` }, width: 240, height: 150, start: 0, length: "end", position: "topLeft", offset: { x: 0.04, y: -0.024 } },
        { asset: { type: "image", src: input.logoUrl }, start: 0, length: "end", position: "topLeft", offset: { x: 0.055, y: -0.03 }, fit: "contain", width: 200, height: 110 },
      ],
    });
  }
  if (captionClips.length) tracks.push({ clips: captionClips });
  tracks.push({ clips: sceneClips });
  if (cardClips.length) tracks.push({ clips: cardClips });
  if (imageClips.length) tracks.push({ clips: imageClips });
  tracks.push({ clips: [{ asset: dottedBackground(T), start: 0, length: "end", width: W, height: H }] });

  const music = (input.musicUrl ?? process.env["EXPLAINER_MUSIC_URL"])?.trim();
  return {
    timeline: {
      background: "#f5f6fa",
      ...(music ? { soundtrack: { src: music, effect: "fadeOut", volume: Math.min(0.3, Math.max(0.02, Number(process.env["REEL_MUSIC_VOLUME"]) || 0.07)) } } : {}),
      tracks,
    },
    output: { format: "mp4", size: { width: W, height: H } },
  };
}

export async function submitExplainerRender(input: ExplainerInput): Promise<string> {
  if (/^rendering\b/i.test(String(input.item.title ?? ""))) {
    throw new Error("The content text is not written yet; the video will start once it is.");
  }
  const { spendGuard, recordSpend } = await import("@/lib/spend-guard.server");
  await spendGuard("shotstack_render"); // refuses (at no cost) once today's limit is reached
  // Natural Indian voice: one Sarvam file per scene, kept in storage. Any failure keeps the Shotstack voice.
  if (!input.voiceUrls && input.scenes && input.scenes.length >= 3) {
    const lang: "hi" | "en" = input.scenes[0]?.lang === "hi" ? "hi" : "en";
    const { sarvamEnabled, sarvamSpeech, speakable, mp3Seconds } = await import("@/lib/sarvam-tts.server");
    if (sarvamEnabled(lang)) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const stamp = Date.now().toString(36);
        const urls: string[] = [];
        const secs: Array<number | null> = [];
        let chars = 0;
        for (let i = 0; i < input.scenes.length; i += 1) {
          const line = input.scenes[i]!.voice;
          const bytes = await sarvamSpeech(line, lang);
          if (!bytes) throw new Error("no audio for a scene");
          const path = `voice/${input.item.id}/${stamp}-${i}.mp3`;
          const { error } = await supabaseAdmin.storage.from("content-media").upload(path, bytes, { contentType: "audio/mpeg", upsert: true });
          if (error) throw new Error(error.message);
          const { data: signed } = await supabaseAdmin.storage.from("content-media").createSignedUrl(path, 6 * 3600);
          if (!signed?.signedUrl) throw new Error("no signed url");
          urls.push(signed.signedUrl);
          secs.push(mp3Seconds(bytes));
          chars += speakable(line).length;
        }
        // Each scene remembers how long its voice line really is, so captions and motion follow the voice.
        input = { ...input, voiceUrls: urls, scenes: input.scenes.map((sc, i) => (secs[i] ? { ...sc, dur: secs[i]! } : sc)) };
        await recordSpend("sarvam_tts", { units: chars, meta: `reel ${lang}` });
      } catch (error) {
        console.error("[explainer] Sarvam voice failed, using the Shotstack voice", error);
      }
    }
  }
  if (input.musicUrl === undefined) input = { ...input, musicUrl: await pickMusic(`${input.item.id}:${new Date().toISOString().slice(0, 10)}`) };
  const send = (embedFont: boolean) => {
    const body = JSON.stringify(buildTimeline(input, embedFont));
    console.log(`[explainer] render request ${Math.round(body.length / 1024)} KB (embedded font: ${embedFont})`);
    return fetch(`${base()}/render`, {
      method: "POST",
      headers: { "x-api-key": key(), "content-type": "application/json" },
      body,
    });
  };
  let res = await send(process.env["EXPLAINER_FONT"]?.trim().toLowerCase() !== "system");
  // 413 = request too large: retry once without the embedded font (uses the system font instead).
  if (res.status === 413) res = await send(false);
  const text = await res.text();
  if (!res.ok) throw new Error(`Shotstack render request failed [${res.status}]: ${text.slice(0, 400)}`);
  const json = JSON.parse(text) as { response?: { id?: string } };
  const id = json.response?.id;
  if (!id) throw new Error("Shotstack did not return a render id.");
  await recordSpend("shotstack_render", { units: Number(process.env["SHOTSTACK_EST_SECONDS"]) || 15, meta: "reel" });
  return id;
}

export async function explainerStatus(id: string): Promise<{ status: "queued" | "in_progress" | "completed" | "failed"; url?: string; error?: string }> {
  const res = await fetch(`${base()}/render/${id}`, { headers: { "x-api-key": key() } });
  const text = await res.text();
  if (!res.ok) throw new Error(`Shotstack status check failed [${res.status}]: ${text.slice(0, 300)}`);
  const r = (JSON.parse(text) as { response?: { status?: string; url?: string; error?: string } }).response ?? {};
  const s = (r.status ?? "").toLowerCase();
  if (s === "done") return { status: "completed", url: r.url };
  if (s === "failed") return { status: "failed", error: r.error || "Shotstack render failed." };
  if (s === "queued" || s === "fetching") return { status: "queued" };
  return { status: "in_progress" };
}

export async function explainerBytes(id: string): Promise<Uint8Array> {
  const st = await explainerStatus(id);
  if (st.status !== "completed" || !st.url) throw new Error("Shotstack video is not ready yet.");
  const res = await fetch(st.url);
  if (!res.ok) throw new Error(`Could not download the Shotstack video [${res.status}]`);
  return new Uint8Array(await res.arrayBuffer());
}
