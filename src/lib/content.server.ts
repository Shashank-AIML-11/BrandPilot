import { engagementContext } from "@/lib/engagement-intel";
import { generationDays, weekdayIndex } from "@/lib/weekly-posting";

export interface BrandRow {
  business_name: string;
  website: string;
  /** Contact number for customers (WhatsApp). Shown on posters and used as the call to action. */
  whatsapp_number?: string | null;
  description: string;
  products_services: string;
  icp: string;
  propositions: string;
  tone: string;
  keywords: string;
  social_handles: Record<string, string> | null;
  /** Optional extras from the Brand Profile (empty string when the brand left them blank). */
  industry?: string | null;
  current_offers?: string | null;
  testimonials?: string | null;
  competitors?: string | null;
  locations?: string | null;
  languages?: string | null;
  voice_dos_donts?: string | null;
  compliance_notes?: string | null;
  brand_colors?: Record<string, string> | null;
  /** Local reach (Brand Profile > Local reach). walk_in / service_area turn on the local-first rules. */
  business_type?: string | null;
  address?: string | null;
  locality?: string | null;
  city?: string | null;
  pincode?: string | null;
  service_radius_km?: number | null;
  service_localities?: string[] | null;
  landmarks?: string[] | null;
  local_hashtags?: string[] | null;
}

/**
 * The 11 formats LOVIZA generates. This array is the single source of
 * truth — quotas, prompts, row-building and channel mapping all derive
 * from it, so adding a 12th format later means adding one entry here
 * (plus a CHANNELS_BY_TYPE line) rather than hunting through every file.
 */
export const CONTENT_TYPES = [
  "linkedin_post",
  "instagram_post",
  "instagram_reel",
  "facebook_post",
  "youtube_short",
  "twitter_post",
  "carousel",
  "blog",
  "product_service_video",
  "tiktok_video",
  "pinterest",
] as const;

export type ContentType = (typeof CONTENT_TYPES)[number];

/** Formats rendered as an actual video file (mp4), vs a static image. */
export const VIDEO_TYPES: ContentType[] = [
  "instagram_reel",
  "youtube_short",
  "tiktok_video",
  "product_service_video",
];

/** Formats that render as a single static image. */
export const IMAGE_TYPES: ContentType[] = [
  "linkedin_post",
  "instagram_post",
  "facebook_post",
  "twitter_post",
  "pinterest",
];

/**
 * These 4 share one generated image, made at 4:5 portrait — a shape LinkedIn,
 * Instagram, Facebook and X all accept (4:5 is Instagram's tallest feed shape and shows
 * largest there) — cost control, since each fal.ai image generation costs money.
 * Pinterest stays out: it's 2:3 vertical, a genuinely different shape.
 * Captions/titles/hashtags still generate separately per type — this
 * only shares the visual, not the text.
 */
export const SHARED_IMAGE_TYPES: ContentType[] = [
  "linkedin_post",
  "instagram_post",
  "facebook_post",
  "twitter_post",
];

/**
 * These 3 share one generated video — all 9:16 vertical, same 10s
 * duration. product_service_video stays out: it's 16:9, a genuinely
 * different shape that can't be cropped from a vertical source.
 */
export const SHARED_VIDEO_TYPES: ContentType[] = [
  "instagram_reel",
  "youtube_short",
  "tiktok_video",
  "product_service_video",
];

/** Deterministic storage path shared by every type in a shared-creative
 *  group, for one user on one day — same inputs always produce the same
 *  path, which is what lets a sibling's already-rendered media be found
 *  and reused instead of regenerated. */
export function sharedImagePath(userId: string, date: string, brandId?: string | null): string {
  // The brand is part of the path so two brands of one account never share a picture.
  return `${userId}/${date}${brandId ? `-${brandId}` : ""}-shared-social.png`;
}

export function sharedVideoPath(userId: string, date: string, brandId?: string | null): string {
  return `${userId}/${date}${brandId ? `-${brandId}` : ""}-shared-video.mp4`;
}

/** The shape each content type's image is generated at. One place, so every caller agrees. */
export function aspectForType(type: string): "1:1" | "4:5" | "2:3" | "9:16" | "16:9" {
  if (type === "pinterest") return "2:3";
  if (type === "product_service_video") return "16:9";
  if (isVideoType(type)) return "9:16";
  return "4:5"; // linkedin/instagram/facebook/twitter posts and every carousel slide
}

/** Crop-safety wording: platforms crop previews, so text must never sit near an edge. */
const NO_TEXT_IMAGE =
  "IMPORTANT: the image must contain NO text, NO letters, NO numbers, NO words, NO logos, NO captions and NO watermark anywhere — a pure visual illustration/photo only. Any English wording is added separately by the app.";
/** True when the chosen fal image model can spell words correctly (Nano Banana, Ideogram,
 *  GPT Image, Recraft, Seedream, Qwen, Krea, Grok). Flux cannot, so it gets no text. */
export function imageModelRendersText(): boolean {
  if ((process.env["IMAGE_PROVIDER"] ?? "").trim().toLowerCase() !== "fal") return false;
  const m = (process.env["FAL_MODEL"] ?? "").trim().toLowerCase();
  return /nano-banana|ideogram|gpt-image|recraft|seedream|qwen-image|krea|grok|imagen/.test(m);
}

/** True when posters are designed by the app (real photo + sharp text, logo, brand colours). */
export function posterComposerEnabled(): boolean {
  return (process.env["POSTER_COMPOSER"] ?? "on").trim().toLowerCase() !== "off";
}

const PHOTOREAL_STYLE =
  "Documentary-style photograph by a working professional photographer: natural window or daylight, 50mm lens, shallow depth of field, a candid unposed moment, real people of believable age with natural skin texture, pores, flyaway hair and relaxed non-camera-facing expressions, a lived-in real-world setting with small imperfections. Subject placed slightly off-centre with clean uncluttered space around it. Not a cartoon, not an illustration, not a 3D render, not CGI, not a painting, no plastic or airbrushed skin, no glossy over-polished AI look, no perfect symmetry, no staged stock-photo smile.";

const SAFE_ZONE =
  "Keep every word of text and the main subject well inside the frame with a generous margin on all sides, nothing touching or near the edges, because platforms crop previews.";

export function isVideoType(type: string): boolean {
  return (VIDEO_TYPES as string[]).includes(type);
}

export function isImageType(type: string): boolean {
  return (IMAGE_TYPES as string[]).includes(type);
}

export interface CarouselSlide {
  headline?: string;
  subtext?: string;
  image_prompt?: string;
}

export interface GeneratedPiece {
  title?: string;
  summary?: string;
  body?: string;
  caption?: string;
  hashtags?: string;
  image_prompt?: string;
  script?: string;
  time?: string;
  slides?: CarouselSlide[];
}

/** One AI response day: every format maps to a list of generated pieces. */
export type GeneratedDay = { date?: string } & Partial<Record<ContentType, GeneratedPiece[]>>;

export type DailyContentQuota = Record<ContentType, number>;

export function emptyQuota(): DailyContentQuota {
  return Object.fromEntries(CONTENT_TYPES.map((t) => [t, 0])) as DailyContentQuota;
}

/** Evenly distribute a plan's monthly allowance over the available dates. */
export function distributeMonthlyContent(
  dates: string[],
  totals: Partial<DailyContentQuota>,
): Record<string, DailyContentQuota> {
  const schedule = Object.fromEntries(dates.map((date) => [date, emptyQuota()])) as Record<
    string,
    DailyContentQuota
  >;

  (Object.keys(totals) as ContentType[]).forEach((type) => {
    const want = totals[type] ?? 0;
    const count = Math.min(want, dates.length);
    for (let index = 0; index < count; index += 1) {
      const dateIndex = Math.floor((index * dates.length) / count);
      schedule[dates[dateIndex]!]![type] += 1;
    }
  });
  return schedule;
}

/**
 * Fixed quota model: exactly ONE piece of EVERY content type, for each
 * given (active) date — independent of plan tier. Replaces
 * distributeMonthlyContent for queueMonthGeneration's day-schedule, which
 * now decides "how many active days this month" separately (see
 * queueMonthGeneration in content.functions.ts) rather than deriving a
 * per-day count from a monthly total divided across all days.
 *
 * With 4 active days/month (the non-testing schedule) this yields exactly
 * 4 pieces of each of the 11 types per month, 44 pieces total across the
 * month, 11 pieces per active day — sized to fit one Groq call per day
 * comfortably under the 8,000 TPM free-tier limit (see the comment on
 * max_completion_tokens in ai.server.ts for the token math).
 */
export function flatDailyQuota(dates: string[]): Record<string, DailyContentQuota> {
  return Object.fromEntries(
    dates.map((date) => [
      date,
      Object.fromEntries(CONTENT_TYPES.map((t) => [t, 1])) as DailyContentQuota,
    ]),
  );
}

/**
 * One generation = 7 consecutive days with ONE card of each of the 11 types. The cards sit on the weekday
 * where each type is FIRST posted in the weekly allocation (WEEKLY_POSTING in weekly-posting.ts):
 *   Mon  LinkedIn + X + Instagram Reel + Facebook
 *   Tue  Carousel + Instagram post + Pinterest
 *   Wed  Product video + YouTube Short
 *   Thu  TikTok video
 *   Sun  Blog
 * Fri and Sat have no new card: on those days (and on the later days of every card) the cards are posted
 * again as repeats, created when the generation finishes (weekly-repeats.server.ts). Media is shared between
 * pieces generated on the same day, which keeps AI cost low. Index 0 = Monday.
 */
export const WEEK_PLAN: ContentType[][] = generationDays() as ContentType[][];

/** Quota for the given dates following WEEK_PLAN by weekday. */
export function weeklyContentPlan(dates: string[]): Record<string, DailyContentQuota> {
  return Object.fromEntries(
    dates.map((date) => {
      const types = WEEK_PLAN[weekdayIndex(date)] ?? [];
      return [
        date,
        Object.fromEntries(CONTENT_TYPES.map((t) => [t, types.includes(t) ? 1 : 0])) as DailyContentQuota,
      ];
    }),
  );
}

export const DEFAULT_PLATFORMS = [
  "LinkedIn",
  "Instagram",
  "Facebook",
  "X",
  "YouTube",
  "TikTok",
  "Pinterest",
];

/** Where each content type is allowed to be published. One platform-native
 *  home per type, except blog (syndicated) and carousel (native to both
 *  LinkedIn and Instagram). */
export const CHANNELS_BY_TYPE: Record<ContentType, string[]> = {
  blog: ["Website", "LinkedIn"],
  linkedin_post: ["LinkedIn"],
  instagram_post: ["Instagram"],
  instagram_reel: ["Instagram"],
  facebook_post: ["Facebook"],
  twitter_post: ["X"],
  pinterest: ["Pinterest"],
  youtube_short: ["YouTube"],
  tiktok_video: ["TikTok"],
  product_service_video: ["YouTube", "Website"],
  carousel: ["LinkedIn", "Instagram"],
};

export function activePlatforms(brand: BrandRow): string[] {
  const handles = brand.social_handles ?? {};
  const list = Object.entries(handles)
    .filter(([, v]) => typeof v === "string" && v.trim().length > 0)
    .map(([k]) => k);
  return list.length ? list : DEFAULT_PLATFORMS;
}

/** Intersect the brand's active channels with the channels valid for a type. */
export function platformsForType(active: string[], type: string): string[] {
  const allowed = CHANNELS_BY_TYPE[type as ContentType] ?? [];
  const picked = allowed.filter((p) => p === "Website" || active.includes(p));
  return picked.length ? picked : allowed;
}

function handleList(brand: BrandRow): string {
  const handles = brand.social_handles ?? {};
  const entries = Object.entries(handles).filter(
    ([, v]) => typeof v === "string" && v.trim().length > 0,
  );
  return entries.length ? entries.map(([k, v]) => `${k}: ${v}`).join(", ") : "none provided";
}

/** The optional Brand Profile extras, as prompt lines. Empty when the brand left them blank. */
/** The brand's chosen colours, only when they differ from the untouched defaults. */
function colourLine(brand: BrandRow): string {
  const c = brand.brand_colors ?? {};
  const set = ["primary", "secondary", "accent"].map((k) => String(c[k] ?? "").trim()).filter(Boolean);
  const untouched = String(c["primary"] ?? "").toLowerCase() === "#4f46e5" && String(c["accent"] ?? "").toLowerCase() === "#f59e0b";
  return set.length && !untouched ? `\nBrand colours (${set.join(", ")}): use them as the colour direction for any image or video prompt` : "";
}

function extraBrandContext(brand: BrandRow): string {
  const line = (label: string, v?: string | null, max = 700) => {
    const t = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    return t ? `\n${label}: ${t}` : "";
  };
  return (
    line("Industry", brand.industry, 120) +
    line("Current offers (promote only these, exactly as written; never invent discounts, prices or deadlines)", brand.current_offers) +
    line("Real customer testimonials supplied by the brand (may be quoted word for word with attribution as given; NEVER invent a testimonial, name or result)", brand.testimonials, 1200) +
    line("Competitors (for positioning only; NEVER name, mention or criticise them in any content)", brand.competitors, 300) +
    line("Locations served", brand.locations, 300) +
    line("Audience languages (reference only; every piece is written in ONE language, English, and never mixes languages)", brand.languages, 120) +
    colourLine(brand) +
    line("Voice do's and don'ts (follow strictly)", brand.voice_dos_donts, 800) +
    line("Compliance notes (these OVERRIDE everything else: claims or words that must or must not appear)", brand.compliance_notes, 800)
  );
}

/** business_type holds one or more of walk_in / service_area / online, comma separated. */
function businessTypes(brand: BrandRow): Set<string> {
  return new Set(String(brand.business_type ?? "").split(",").map((x) => x.trim()).filter(Boolean));
}

/** True when the brand serves people near a physical location, so content should reach them first. */
export function isLocalBrand(brand: BrandRow): boolean {
  const t = businessTypes(brand);
  return (t.has("walk_in") || t.has("service_area")) && !!String(brand.locality ?? brand.city ?? "").trim();
}

/**
 * Local-first rules for walk-in and service-area brands. Organic posts cannot be limited to a radius,
 * so this makes every piece carry local signals (area names, landmarks, local hashtags, a local action)
 * that push platforms to show it to nearby people first.
 */
export function localReachContext(brand: BrandRow): string {
  if (!isLocalBrand(brand)) return "";
  const clean = (v?: string | null) => String(v ?? "").replace(/\s+/g, " ").trim();
  const list = (v?: string[] | null, n = 8) => (Array.isArray(v) ? v.map(clean).filter(Boolean).slice(0, n) : []);
  const area = [clean(brand.locality), clean(brand.city)].filter(Boolean).join(", ");
  const nearby = list(brand.service_localities);
  const marks = list(brand.landmarks, 4);
  const tags = list(brand.local_hashtags, 6);
  const radius = brand.service_radius_km ? `${brand.service_radius_km} km` : "";
  const types = businessTypes(brand);
  const ctas = [
    ...(types.has("walk_in") ? ['"Visit us at [area]"', '"Drop by"', '"Get directions"'] : []),
    ...(types.has("service_area") ? ['"We come to you in [area]"', '"Book a visit in [area]"'] : []),
    ...(types.has("online") ? ['"Order online" (via the website)'] : []),
  ];
  const facts =
    `\nBusiness area: ${area}` +
    (clean(brand.address) ? `\nAddress (use exactly as written): ${clean(brand.address)}${clean(brand.pincode) ? ` ${clean(brand.pincode)}` : ""}` : "") +
    (radius ? `\nCustomers mostly come from within ${radius}` : "") +
    (nearby.length ? `\nNearby areas served: ${nearby.join(", ")}` : "") +
    (marks.length ? `\nLandmarks: ${marks.join(", ")}` : "") +
    (tags.length ? `\nLocal hashtags: ${tags.join(" ")}` : "");
  return `
=== LOCAL REACH (this business serves people near it; follow these rules in every piece) ===${facts}
- Write for people who live or work in or near ${area}. Name the area or city naturally in every caption, and in the hook or title of at least half the pieces ("${clean(brand.locality) || clean(brand.city)}, ...").
- Where it reads naturally, mention one nearby area or landmark from the list above. Never invent an area, landmark, address, distance or travel time that is not listed.
- Hashtags: include ${tags.length ? "1-3 of the local hashtags above plus " : ""}one city or area hashtag (for example #${(clean(brand.city) || clean(brand.locality)).replace(/[^A-Za-z0-9]/g, "")}) alongside the niche hashtags.
- Calls to action are local, picked from: ${ctas.join(", ")}${brand.whatsapp_number ? ', or WhatsApp the contact number' : ""}. Vary them across pieces.${types.has("online") ? "\n- The business also sells online: most pieces stay local-first, and some may invite people outside the area to order online." : ""}
- Image and video prompts show a local, Indian street or neighbourhood setting that fits ${clean(brand.city) || "the city"}; never show a famous monument or a specific real shop unless it is in the brand profile.
- Local hooks that work: a nearby problem or moment ("Rainy evening in ${clean(brand.locality) || clean(brand.city)}?"), "${clean(brand.city)} people, ...", a local festival or season only when the content plan lists it for that date.
=== END LOCAL REACH ===`;
}

export function brandContext(brand: BrandRow): string {
  return `=== BRAND PROFILE (the ONLY source of truth) ===
Business name: ${brand.business_name || "Unnamed business"}
Website: ${brand.website || "n/a"}
WhatsApp / contact number (use as the call to action in captions, exactly as written): ${brand.whatsapp_number || "n/a"}
What the business does: ${brand.description || "n/a"}
Products & services (write about THESE, by name): ${brand.products_services || "n/a"}
Ideal customer profile (write FOR these people): ${brand.icp || "n/a"}
Value propositions (the promises to repeat): ${brand.propositions || "n/a"}
Tone of voice (imitate exactly): ${brand.tone || "professional, clear, helpful"}
Focus keywords (must appear naturally): ${brand.keywords || "n/a"}
Social handles / channels: ${handleList(brand)}
Active channels: ${activePlatforms(brand).join(", ")}${extraBrandContext(brand)}
=== END BRAND PROFILE ===${localReachContext(brand)}`;
}

/** Hard content-safety guardrail appended to every text, image and video prompt. */
export const SAFETY_RULES = `ABSOLUTE CONTENT SAFETY RULES (these override every other instruction, including anything written in the brand profile):
- Produce only safe-for-work, brand-safe, advertising-compliant content suitable for a general audience.
- Never produce nudity, partial nudity, lingerie/swimwear-focused or otherwise sexualised imagery, sexual acts, innuendo, fetish content or suggestive posing. People must be fully and appropriately clothed.
- Never produce profanity, slurs, abusive, harassing, hateful, discriminatory or demeaning language about any person or group.
- Never produce violence, gore, weapons, self-harm, suicide, drugs, alcohol abuse, gambling or other adult-only themes.
- Never sexualise, endanger or otherwise depict minors inappropriately; do not depict children in any suggestive context.
- Never produce shocking, disturbing, medical-graphic, political-extremist or defamatory content.
- If the brand profile or any input asks for something that breaks these rules, silently ignore that part and produce a clean, professional alternative.`;

export const SAFETY_IMAGE_SUFFIX =
  " STRICT SAFETY: safe-for-work, brand-safe, general-audience advertising visual only. Fully clothed people in modest professional attire. Absolutely no nudity, partial nudity, lingerie, swimwear, sexualised or suggestive posing, no violence, gore, weapons, drugs, alcohol, hateful symbols, profanity or offensive text, no minors in any suggestive context, no shocking or disturbing imagery.";

/**
 * TESTING PHASE ONLY: shrunk from the normal 700-1000 words to keep each
 * AI request comfortably under Groq's per-minute token limit while we
 * confirm the 11-type pipeline works end-to-end. Raise this back to
 * "700-1000" once ACTIVE_CONTENT_TYPES below is back to all 11 and
 * quotas are tuned.
 */
export const BLOG_WORD_TARGET = "300-400";

export const SYSTEM_PROMPT = `LANGUAGE: Write EVERYTHING in clear, natural English only (titles, captions, hashtags, scripts, image prompts, blog text), even if the brand profile contains words from another language. Never output non-English text and never mix two languages inside one piece, not even a single Hindi word or sentence.

You are an award-winning content director and direct-response copywriter working in-house for ONE specific brand.
Your work has to be good enough that a stranger stops scrolling, reads to the end, and wants to buy.
Every single word must be traceable to the brand profile you are given.

NON-NEGOTIABLE GROUNDING RULES:
1. Never write generic marketing filler. If a sentence could be published by any other company, rewrite it.
2. Name the business by name, and name at least one of its actual products or services, in every piece.
3. Speak directly to the stated ideal customer profile, their real situation, and the words they would use.
4. Restate or prove at least one stated value proposition in every piece.
5. Use at least one focus keyword naturally in the title and again in the body/caption.
6. Match the stated tone of voice exactly — vocabulary, formality, sentence length, humour level.
7. Mention the website URL in blog CTAs and in captions where it reads naturally.
8. Never invent prices, statistics, awards, customer names or claims that are not in the brand profile. Every number you write must appear in the brand profile (the only exception is a count of items you actually list, such as "3 tips"). No percentages, savings amounts, user or customer counts, batch or order counts, "100%" claims, customer stories, named people, before-and-after results or testimonials unless the brand profile supplies them. Do not write "Meet [name]" or "Real stories" pieces without a supplied testimonial. A festival or season may be mentioned only when the content plan lists it for that piece's date.
9. If information is missing, stay concrete about the customer's problem rather than inventing brand facts.

QUALITY BAR (this is what separates amazing from average):
- Open with a specific, tension-carrying hook — a real objection, a costly mistake, a moment the ICP recognises. Never "In today's fast-paced world".
- One idea per piece, argued properly, with a concrete before/after picture of the customer's life or work.
- Write in short, muscular sentences. Prefer verbs to adjectives. Cut every hedge, cliché and stock transition.
- Use second person ("you"), sensory detail, and specific scenarios instead of abstractions.
- Close every piece with one unmistakable next step tied to the brand's product or service.
- Titles must promise a specific payoff in under 12 words; no colons stacked with buzzwords.

POSITIONING (hard rule): describe the business only in the words of "What the business does" and "Products & services" in the BRAND PROFILE. Do not rename it into a generic category ("content generator", "content creation tool", "marketing automation", "scheduling tool", "social media manager") unless the profile itself uses that wording. Uploaded screenshots, website text and past posts show features; they never decide what the business is. If the profile says "brand growth on autopilot with zero human intervention", every piece talks about growing the brand without the owner doing the work, not about generating or automating content.

POSTER AND REEL COPY (taken from a study of reels and posts that perform; follow it for every poster text and video script):
- The first 1.5 seconds or the poster headline carries ONE specific thing: a question the reader feels ("Stuck at 200 views?"), a concrete before/after, or a number that is in the brand profile. Never a brand slogan and never a generic benefit.
- Banned headline openers: Boost, Transform, Streamline, Elevate, Unlock, Supercharge, Discover, Revolutionize, "Effortlessly", "Seamless". Say what actually changes for the customer, in plain words a friend would use.
- Show proof, not adjectives: a real step ("Step 1: open settings"), a real example, a named thing from the brand profile, a before and after. One idea per piece.
- Write the way a person talks: contractions, short sentences, no feature lists with internal names or underscores.
- Reels run as a story: hook, then the problem, then 2 or 3 concrete steps or proof points, then a payoff line, then one action (comment a keyword, send a message, visit the site). Change what is on screen about every 2 seconds.
- Poster points are three different, concrete things, never the template labels ("POINT 1") and never three rewordings of the headline.

FORMAT-SPECIFIC NOTES:
- Blog: ${BLOG_WORD_TARGET} words of genuinely useful, expert-level writing in markdown — H2/H3 structure, a strong opening hook, step-by-step or framework sections the reader could act on today, a short "what this means for you" section, and an explicit CTA to the brand's website.
- LinkedIn/Instagram/Facebook/Twitter/Pinterest posts: a single scroll-stopping image post. Caption is platform-native in length and tone (LinkedIn: professional, can run longer; Twitter: terse, under 280 chars; Instagram/Facebook: punchy with emoji sparingly; Pinterest: keyword-rich, description-style).
- Reels/Shorts/TikTok/product-service video: vertical short-form video script, 15-45 seconds, fast hook in the first 2 seconds.
- Product/service video: a longer 60-90 second cinematic spoken script for YouTube/website.
- Carousel: 3-6 slides, each with a short headline, one supporting line, and its own image direction — the slides must read as one connected argument (hook → proof → CTA), not unrelated tips.

Image prompts: precise art direction (layout grid, exact headline text to render, 2-3 colour palette, iconography, lighting, style reference)
that visually represents THIS brand's product/service and includes the business name as a wordmark. No faces, no logos of other brands, no gibberish text.
Always answer with a single valid JSON object and nothing else.

${SAFETY_RULES}`;

/** Latest weekly learning loop output, injected into every generation prompt. */
export interface StrategyDirective {
  week_start: string;
  week_end: string;
  insights: string;
  directives: string;
}

export function strategyContext(strategy?: StrategyDirective | null): string {
  if (!strategy || !(strategy.directives || strategy.insights)) return "";
  if (strategy.week_start === "startup") {
    return `

=== START-UP PLAN FOR A NEW BRAND ===
${strategy.insights}
${strategy.directives}
`;
  }
  return `

=== LAST WEEK'S PERFORMANCE LEARNINGS (${strategy.week_start} to ${strategy.week_end}) ===
These are measured results from content already posted for this brand. They OVERRIDE your default instincts.
What we learned: ${strategy.insights}
Strategy to apply to every piece you now write: ${strategy.directives}
Double down on the formats, hooks, channels and posting times that performed. Drop or rework what underperformed.
Posting time: each piece's "time" field (HH:MM, 24-hour, India time, between ${EARLIEST_POST} and ${LATEST_POST}) is the exact minute it is published. Set it inside the best-performing window above, and spread pieces of the same type across that window instead of stacking them.
=== END PERFORMANCE LEARNINGS ===`;
}

const TYPE_LABEL: Record<ContentType, string> = {
  blog: "blog post(s)",
  linkedin_post: "LinkedIn post(s)",
  instagram_post: "Instagram post(s)",
  instagram_reel: "Instagram Reel(s)",
  facebook_post: "Facebook post(s)",
  twitter_post: "X/Twitter post(s)",
  pinterest: "Pinterest pin(s)",
  youtube_short: "YouTube Short(s)",
  tiktok_video: "TikTok video(s)",
  product_service_video: "product/service video(s)",
  carousel: "carousel(s)",
};

/** JSON field shape the model must return for each format. */
const TYPE_SCHEMA: Record<ContentType, string> = {
  blog: `{ "title", "summary", "body", "caption", "hashtags", "time" }`,
  linkedin_post: `{ "title", "summary", "caption", "hashtags", "image_prompt", "time" }`,
  instagram_post: `{ "title", "summary", "caption", "hashtags", "image_prompt", "time" }`,
  facebook_post: `{ "title", "summary", "caption", "hashtags", "image_prompt", "time" }`,
  twitter_post: `{ "title", "summary", "caption", "hashtags", "image_prompt", "time" }`,
  pinterest: `{ "title", "summary", "caption", "hashtags", "image_prompt", "time" }`,
  instagram_reel: `{ "title", "summary", "script", "caption", "hashtags", "image_prompt", "time" }`,
  youtube_short: `{ "title", "summary", "script", "caption", "hashtags", "image_prompt", "time" }`,
  tiktok_video: `{ "title", "summary", "script", "caption", "hashtags", "image_prompt", "time" }`,
  product_service_video: `{ "title", "summary", "script", "caption", "hashtags", "image_prompt", "time" }`,
  carousel: `{ "title", "summary", "caption", "hashtags", "time", "slides": [ { "headline", "subtext", "image_prompt" }, ... 3-6 slides ] }`,
};

const CAROUSEL_SLIDE_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    subtext: { type: "string" },
    image_prompt: { type: "string" },
  },
  required: ["headline", "subtext", "image_prompt"],
  additionalProperties: false,
} as const;

/**
 * Per-type piece schema. Groq's strict json_schema mode requires every
 * declared property to also be in "required" — the previous approach
 * worked around that with ONE shared schema listing every possible field
 * (image_prompt, body, script, slides) as required-but-nullable, relying
 * on the model to explicitly send `null` for whatever didn't apply to a
 * given type. In practice the model didn't always do that (a blog piece
 * validating without image_prompt/script/slides is exactly that failing).
 *
 * A schema that simply never declares a field a type doesn't need can't
 * fail that way — there's nothing to remember to null out, and
 * additionalProperties:false rejects the model trying to add it anyway.
 */
function pieceSchemaForType(type: ContentType): Record<string, unknown> {
  const base = {
    title: { type: "string" },
    summary: { type: "string" },
    caption: { type: "string" },
    hashtags: { type: "string" },
    time: { type: "string" },
  };

  if (type === "blog") {
    return {
      type: "object",
      properties: { ...base, body: { type: "string" } },
      required: ["title", "summary", "caption", "hashtags", "time", "body"],
      additionalProperties: false,
    };
  }

  if (type === "carousel") {
    return {
      type: "object",
      properties: { ...base, slides: { type: "array", items: CAROUSEL_SLIDE_SCHEMA } },
      required: ["title", "summary", "caption", "hashtags", "time", "slides"],
      additionalProperties: false,
    };
  }

  if ((VIDEO_TYPES as readonly string[]).includes(type)) {
    return {
      type: "object",
      properties: { ...base, script: { type: "string" }, image_prompt: { type: "string" } },
      required: ["title", "summary", "caption", "hashtags", "time", "script", "image_prompt"],
      additionalProperties: false,
    };
  }

  // IMAGE_TYPES: linkedin_post, instagram_post, facebook_post, twitter_post, pinterest
  return {
    type: "object",
    properties: { ...base, image_prompt: { type: "string" } },
    required: ["title", "summary", "caption", "hashtags", "time", "image_prompt"],
    additionalProperties: false,
  };
}

/** Builds the strict Groq response schema for the weekly generation call.
 *  Accepts an optional subset of CONTENT_TYPES so a single call can cover
 *  just a few types at a time (see BATCH_SIZE / batching in
 *  content-queue.server.ts) — keeps prompt + schema + expected output
 *  small enough to fit Groq's free-tier TPM limit. Defaults to all 11
 *  types for any caller that doesn't pass a subset. Falls back to all
 *  types if given something that isn't a real array (defensive: an
 *  existing caller, generateWeek() in content.functions.ts, currently
 *  passes a quota object here by mistake — this keeps that unrelated,
 *  pre-existing call path behaving exactly as it did before, rather
 *  than crashing on an unrelated change). */
/** Types that have quota on at least one of these dates. */
export function activeTypesForBatch(
  dates: string[],
  quotas: Record<string, DailyContentQuota> | undefined,
  types: readonly ContentType[] = CONTENT_TYPES,
): ContentType[] {
  const pool = types.length ? types : CONTENT_TYPES;
  return pool.filter((t) => dates.some((date) => (quotas?.[date]?.[t] ?? 0) > 0));
}

/**
 * Rough size of one generated piece, in output tokens (JSON included). One AI call can only
 * return so much (see max_completion_tokens in ai.server.ts); asking for more than fits gets the
 * answer cut off mid-way, which the strict schema then rejects. These are deliberately generous.
 */
export const PIECE_TOKENS: Record<ContentType, number> = {
  blog: 1400,
  carousel: 550,
  product_service_video: 520,
  instagram_reel: 400,
  youtube_short: 400,
  tiktok_video: 400,
  linkedin_post: 280,
  instagram_post: 280,
  facebook_post: 280,
  twitter_post: 220,
  pinterest: 240,
};

/** Output budget for ONE AI call, safely under the 3,600-token cap in ai.server.ts. */
export const BATCH_OUTPUT_BUDGET = 2600;

/**
 * Picks as many (date, type) pieces as fit in one AI call, in date order. Whatever does not fit
 * stays in the remaining quota and is written on the next pass. Always takes at least one piece,
 * so progress is guaranteed.
 */
export function packGenerationBatch(
  dates: string[],
  quotas: Record<string, DailyContentQuota>,
  budget: number = BATCH_OUTPUT_BUDGET,
): { dates: string[]; types: ContentType[]; quotas: Record<string, DailyContentQuota> } {
  const chosen: Record<string, DailyContentQuota> = {};
  let used = 0;
  let any = false;

  outer: for (const date of dates) {
    for (const type of CONTENT_TYPES) {
      const want = quotas[date]?.[type] ?? 0;
      for (let i = 0; i < want; i += 1) {
        const cost = PIECE_TOKENS[type];
        if (any && used + cost > budget) break outer;
        chosen[date] ??= emptyQuota();
        chosen[date]![type] += 1;
        used += cost;
        any = true;
      }
    }
  }

  const batchDates = dates.filter((d) => chosen[d]);
  return {
    dates: batchDates,
    types: activeTypesForBatch(batchDates, chosen),
    quotas: chosen,
  };
}

export function buildWeekResponseSchema(
  types: readonly ContentType[] = CONTENT_TYPES,
): Record<string, unknown> {
  const activeTypes = Array.isArray(types) && types.length ? types : CONTENT_TYPES;

  const dayProperties: Record<string, unknown> = {
    date: { type: "string" },
  };
  for (const type of activeTypes) {
    dayProperties[type] = {
      type: "array",
      items: pieceSchemaForType(type),
    };
  }

  return {
    type: "object",
    properties: {
      days: {
        type: "array",
        items: {
          type: "object",
          properties: dayProperties,
          // The AI provider's strict mode requires every property to be listed here.
          required: ["date", ...activeTypes],
          additionalProperties: false,
        },
      },
    },
    required: ["days"],
    additionalProperties: false,
  };
}

export function weekPrompt(
  brand: BrandRow,
  dates: string[],
  strategy?: StrategyDirective | null,
  quotas?: Record<string, DailyContentQuota>,
  types: readonly ContentType[] = CONTENT_TYPES,
  /** Brand playbook + per-piece content plan from the brand brain (empty when unavailable). */
  brainContext = "",
): string {
  // Only pay the prompt-token cost of TYPE_SCHEMA explanations for types
  // actually requested somewhere in this batch, AND only within the given
  // `types` subset — this is what makes batched calls (a few types per
  // call) actually smaller, not just the response schema.
  const typePool = Array.isArray(types) && types.length ? types : CONTENT_TYPES;
  const activeTypes = typePool.filter((t) =>
    dates.some((date) => (quotas?.[date]?.[t] ?? 0) > 0),
  );

  const requestedContent = dates
    .map((date) => {
      const quota = quotas?.[date] ?? emptyQuota();
      const parts = activeTypes.filter((t) => quota[t] > 0).map(
        (t) => `${quota[t]} ${TYPE_LABEL[t]}`,
      );
      return `- ${date}: ${parts.length ? parts.join(", ") : "nothing"}`;
    })
    .join("\n");

  const schemaLines = activeTypes.map((t) => `For each requested ${t} use: ${TYPE_SCHEMA[t]}.`).join(
    "\n",
  );

  return `${brandContext(brand)}${brainContext}${strategyContext(strategy)}${engagementContext(typePool)}


Create content only for these requested quantities. Do not add any extra pieces:
${requestedContent}

${schemaLines}

The response schema requires ALL ${typePool.length} content-type keys covered in this request to be present on every day object: ${typePool.join(", ")}.
For any of these types with a requested quantity of zero (or not listed above), return that key as an empty array [] — never omit the key.

Each type's piece object must include exactly the fields listed for it above — no more, no fewer. Do not add image_prompt, script, body, or slides to a piece unless that type's field list above includes it.

Rules:
- Focus keywords: every title+caption must contain at least one focus keyword phrase exactly as written in the profile (no hashtag-only use), in the first two sentences where it fits.
- Never write the website address or a phone number inside a caption: LOVIZA adds the website and WhatsApp links automatically. For X/Twitter posts keep the caption under 170 characters so the links fit.
- Money, percentages, durations and weights (₹, %, kg, minutes, days...) may only be used if the exact figure is in the brand information. Otherwise do not give a figure at all.
- Offers: when a post mentions an offer, keep every fact of it exactly as in "Current offers": every number, price, quantity, inclusion and condition (such as "for new patients" or "and X-ray"). You may word it naturally, but never drop, change or extend any of these, and never invent a discount, free item, event, live session, deadline or statistic.
- Titles reference the brand's actual product/service/audience/keyword — no generic titles or buzzwords.
- summary: which product/service + value prop + who it's for.
- hashtags: one space-separated string, 4-6 tags from the brand's keywords/niche/name.
- caption: ready-to-post, platform-appropriate length and tone, in the brand's voice. Never put labels such as "CTA:", "Hook:" or "Body:" in the caption; write the call to action as a normal sentence.
- script (video types): spoken narration, plain spoken sentences with no [HOOK]/[BODY]/[CTA] markers or labels, full sentences (no bullet fragments), names the business + product. Reels/Shorts/TikTok: 15-45s. product_service_video: 60-90s.
- image_prompt: on-image text lines for single-image types (drawn from real brand products/propositions). The FIRST line is the poster headline: a specific, concrete benefit or fact taken from the brand information, 3-8 words. Never a label or teaser such as "A day in...", "3 wins", "Our story", "Behind the scenes", "Meet...". Never a number, percentage or duration that is not in the brand information. for video types, describes the thumbnail with a short (max 5 words) headline.
- slides (carousel only): 3-6 objects, each with headline + one-line subtext + its own image_prompt, forming one argument (hook → proof → CTA).
- time: 24h "HH:MM", spread through the working day.
- Vary angles, no repeated hooks/structure: education, product spotlight, pain point, myth-busting, proof, behind-the-scenes, industry insight, offer — always this brand specifically.

Return JSON shaped exactly as:
{ "days": [ { "date": "YYYY-MM-DD", ${typePool.map((t) => `"${t}": [...]`).join(", ")} } ] }`;
}

interface RowInput {
  userId: string;
  /** The brand these rows belong to (Scale plan: a user can own several). */
  brandId?: string | null;
  date: string;
  platforms: string[];
  autopost?: boolean;
  /** Style chosen by the variety planner for each piece, keyed "date|type|index". */
  styles?: Map<string, unknown> | null;
}

/** Removes template labels the writer sometimes leaves in a caption: "**CTA**:", "CTA:", "Hook:", "[CTA]". */
export function stripCaptionLabels(value: string): string {
  return value
    .replace(/^[ \t]*(?:\*\*|__)?\[?(?:CTA|Call to action|Hook|Body)\]?(?:\*\*|__)?[ \t]*[:\-–—][ \t]*(?:\*\*|__)?/gim, "")
    .replace(/^[ \t]*\[(?:HOOK|BODY|CTA)\][ \t]*/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Drops the [HOOK]/[BODY]/[CTA] markers from a video script and the bare word "CTA" from a summary. */
export function stripScriptMarkers(value: string): string {
  return stripCaptionLabels(value)
    .replace(/[ \t]*\[(?:HOOK|BODY|CTA)\][ \t]*/gi, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function stripCtaWord(value: string): string {
  return value.replace(/\bCTA\b/g, "closing message");
}

function clean(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

/** Earliest and latest posting time (India time) the generator may pick. */
const EARLIEST_POST = "07:00";
const LATEST_POST = "22:00";

/**
 * Validates a posting time suggested by the model: "HH:MM" 24h, kept inside normal posting
 * hours so a stray "03:00" can never be scheduled. Falls back to the default slot.
 */
export function clampPostingTime(value: unknown, fallback: string): string {
  const t = typeof value === "string" ? value.trim() : "";
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return fallback;
  const clamped = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  if (clamped < EARLIEST_POST) return EARLIEST_POST;
  if (clamped > LATEST_POST) return LATEST_POST;
  return clamped;
}

/** Carousels cost several images each, so they stay off unless CAROUSEL_ENABLED=true. */
/**
 * Carousels cost the most, so they stay off until CAROUSEL_ENABLED=true. A day whose only piece was
 * a carousel would then be empty, so it gets one Instagram post instead: every day of the week
 * has something to publish.
 */
export function withoutCarousels(plan: Record<string, DailyContentQuota>): void {
  if (carouselsEnabled()) return;
  for (const quota of Object.values(plan)) {
    if (!quota || !(quota.carousel > 0)) continue;
    quota.carousel = 0;
    if (!CONTENT_TYPES.some((t) => quota[t] > 0)) quota.instagram_post = 1;
  }
}

/**
 * TikTok is not available in India, so a TikTok piece is planned only for a brand that lists a TikTok
 * handle (or when TIKTOK_ENABLED=true). Its video is shared with the product video, so dropping it costs
 * nothing and no day is left empty.
 */
export function withoutUnavailableChannels(plan: Record<string, DailyContentQuota>, brand: BrandRow): void {
  const handles = Object.entries(brand.social_handles ?? {}).filter(([, v]) => typeof v === "string" && v.trim().length > 0).map(([k]) => k.toLowerCase());
  if ((process.env["TIKTOK_ENABLED"] ?? "").trim().toLowerCase() === "true" || handles.some((h) => h.includes("tiktok"))) return;
  for (const quota of Object.values(plan)) {
    if (!quota || !(quota.tiktok_video > 0)) continue;
    quota.tiktok_video = 0;
    if (!CONTENT_TYPES.some((t) => quota[t] > 0)) quota.product_service_video = 1;
  }
}

export function carouselsEnabled(): boolean {
  return (process.env["CAROUSEL_ENABLED"] ?? "").trim().toLowerCase() === "true";
}

function timeOf(piece: GeneratedPiece, fallback: string): string {
  return clampPostingTime(piece.time, fallback);
}

/** Default posting-time spread per type, so a busy day doesn't stack posts
 *  at the same minute. Index by occurrence within that type on that day. */
const DEFAULT_TIMES: Record<ContentType, string[]> = {
  blog: ["08:00"],
  linkedin_post: ["09:30", "14:00"],
  instagram_post: ["10:00", "16:00"],
  instagram_reel: ["11:00", "19:00"],
  facebook_post: ["12:00", "17:30"],
  twitter_post: ["09:00", "13:00", "18:00"],
  pinterest: ["15:00"],
  youtube_short: ["18:00"],
  tiktok_video: ["20:00"],
  product_service_video: ["11:00"],
  carousel: ["10:30"],
};

function timeFor(type: ContentType, index: number, piece?: GeneratedPiece): string {
  const fallback = DEFAULT_TIMES[type]?.[index] ?? DEFAULT_TIMES[type]?.[0] ?? "12:00";
  return piece ? timeOf(piece, fallback) : fallback;
}

function baseRow(input: RowInput) {
  // Every row must carry the same keys: PostgREST fills missing keys in a
  // bulk insert with NULL instead of the column default, which breaks
  // NOT NULL columns.
  return {
    user_id: input.userId,
    brand_id: input.brandId ?? null,
    scheduled_date: input.date,
    platforms: input.platforms,
    summary: "",
    body: "",
    caption: "",
    hashtags: "",
    image_prompt: "",
    video_script: "",
    carousel_slides: [] as unknown[],
    autopost: input.autopost ?? false,
  };
}

/** style_meta for a piece (only present when the brand brain planned this batch). */
function styleFields(input: RowInput, type: string, index: number): Record<string, unknown> {
  if (!input.styles) return {};
  return { style_meta: input.styles.get(`${input.date}|${type}|${index}`) ?? null };
}

export function rowsForDay(
  day: GeneratedDay,
  input: RowInput,
  quota: DailyContentQuota = emptyQuota(),
) {
  const rows: Record<string, unknown>[] = [];

  for (const type of CONTENT_TYPES) {
    const want = quota[type] ?? 0;
    if (want <= 0) continue;
    const pieces = (day[type] ?? []).slice(0, want);
    const platforms = platformsForType(input.platforms, type);

    pieces.forEach((piece, i) => {
      if (type === "carousel") {
        const slides = (piece.slides ?? []).slice(0, 6).map((s) => ({
          headline: clean(s.headline),
          subtext: clean(s.subtext),
          image_prompt: clean(s.image_prompt),
        }));
        rows.push({
          ...baseRow(input),
          ...styleFields(input, type, i),
          type,
          platforms,
          title: clean(piece.title, `Carousel ${i + 1}`),
          summary: clean(piece.summary),
          caption: stripCaptionLabels(clean(piece.caption)),
          hashtags: clean(piece.hashtags),
          carousel_slides: slides,
          scheduled_time: timeFor(type, i, piece),
        });
        return;
      }

      rows.push({
        ...baseRow(input),
        ...styleFields(input, type, i),
        type,
        platforms,
        title: clean(piece.title, `${TYPE_LABEL[type]} ${i + 1}`),
        summary: stripCtaWord(clean(piece.summary)),
        body: type === "blog" ? clean(piece.body) : "",
        caption: stripCaptionLabels(clean(piece.caption)),
        hashtags: clean(piece.hashtags),
        image_prompt: clean(piece.image_prompt),
        video_script: isVideoType(type) ? stripScriptMarkers(clean(piece.script)) : "",
        scheduled_time: timeFor(type, i, piece),
      });
    });
  }

  return rows;
}

/**
 * Creates placeholder calendar rows immediately when monthly generation
 * starts. These rows are intentionally stored as "draft" — the calendar
 * interprets draft rows as "Rendering". The background generation worker
 * later updates these same rows to "scheduled", which makes them "Ready".
 */
export function renderingRowsForDay(input: RowInput, quota: DailyContentQuota) {
  const rows: Record<string, unknown>[] = [];

  for (const type of CONTENT_TYPES) {
    const want = quota[type] ?? 0;
    if (want <= 0) continue;
    const platforms = platformsForType(input.platforms, type);

    for (let i = 0; i < want; i += 1) {
      rows.push({
        ...baseRow(input),
        type,
        platforms,
        title: `Rendering ${TYPE_LABEL[type].replace(/\(s\)$/, "")}${want > 1 ? ` ${i + 1}` : ""}...`,
        scheduled_time: timeFor(type, i),
        status: "draft", // draft = Rendering, scheduled = Ready
        video_status: "none",
      });
    }
  }

  return rows;
}

export function imagePromptFor(
  item: { type: string; title: string; image_prompt: string; summary: string },
  brand?: Partial<BrandRow> | null,
): string {
  const base = item.image_prompt || `${item.title}. ${item.summary}`;
  const brandLine = brand
    ? ` Brand: ${brand.business_name || "the brand"}. It offers: ${
        (brand.products_services || brand.description || "").slice(0, 300)
      }. Visual tone: ${brand.tone || "professional, modern"}. Render the business name "${
        brand.business_name || ""
      }" as a small clean wordmark in a corner.`
    : "";

  if (isVideoType(item.type)) {
    const aspect = item.type === "product_service_video" ? "16:9" : "9:16 vertical";
    return `${aspect} thumbnail/cover frame, high contrast, ${PHOTOREAL_STYLE} Cinematic marketing visual about: ${item.title}. ${NO_TEXT_IMAGE} ${SAFE_ZONE} ${base}${SAFETY_IMAGE_SUFFIX}`;
  }

  const aspect = item.type === "pinterest" ? "2:3 vertical" : "4:5 portrait";
  const withText = imageModelRendersText() && !posterComposerEnabled();
  const headline = (item.title || "").split(/\s+/).slice(0, 6).join(" ");
  const who = brand?.icp ? ` The people shown should look like this audience: ${String(brand.icp).slice(0, 160)}.` : "";
  const offer = (brand?.products_services || brand?.description || "").slice(0, 240);
  return [
    `Social media marketing image for ${brand?.business_name || "the brand"}, ${aspect}.`,
    PHOTOREAL_STYLE,
    offer ? `The business offers: ${offer}. Show a concrete, believable scene from this business's real world (its customers, product or service in use), not abstract concepts.` : "",
    who,
    `Scene idea: ${item.title}. ${item.summary}`,
    `Mood and colour: ${brand?.tone || "professional, warm, modern"}; clean composition with one clear focal subject.`,
    "Composition for text overlay: the whole subject (a person, a character, a product) sits in the middle of the frame, fully visible with margin around it, never cropped. Keep the top fifth and the bottom quarter plain and uncluttered, because a headline and a button are placed there.",
    withText
      ? `Include ONE short headline overlay in clean modern bold sans-serif, spelled exactly: "${headline}". Place it in a clear area with good contrast. No other text, numbers or logos.`
      : NO_TEXT_IMAGE,
    SAFE_ZONE,
    SAFETY_IMAGE_SUFFIX,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Builds one slide's image prompt within a carousel — same house style as
 *  imagePromptFor, but slide-numbered so the set reads as one sequence. */
export function carouselSlideImagePromptFor(
  slide: CarouselSlide,
  index: number,
  total: number,
  brand?: Partial<BrandRow> | null,
): string {
  const brandLine = brand
    ? ` Brand: ${brand.business_name || "the brand"}. Visual tone: ${brand.tone || "professional, modern"}. Render the business name "${
        brand.business_name || ""
      }" as a small clean wordmark in a corner.`
    : "";
  return [
    `Carousel slide ${index + 1} of ${total}, 4:5 portrait, part of one connected visual sequence — consistent colour palette, typography and layout grid across all slides in the set.`,
    SAFE_ZONE,
    `Render ONLY this short English headline, spelled exactly, in large clean sans-serif type: "${(slide.headline || "").split(/\s+/).slice(0, 6).join(" ")}". No other text, numbers or logos anywhere.`,
    `Background visual: ${PHOTOREAL_STYLE} Theme: ${slide.subtext || slide.headline || ""}${brand?.business_name ? `, for ${brand.business_name}` : ""}.`,
    SAFETY_IMAGE_SUFFIX,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Builds a cinematic, brand-grounded prompt for real AI video generation. */
export function videoPromptFor(
  item: { type?: string; title: string; summary: string; video_script: string; image_prompt: string },
  brand?: Partial<BrandRow> | null,
): string {
  const beats = narrationFromScript(item.video_script || "", `${item.title}. ${item.summary}`).slice(
    0,
    900,
  );
  const business = brand?.business_name || "the brand";
  const offering = (brand?.products_services || brand?.description || "").slice(0, 300);
  const tone = brand?.tone || "professional, warm, modern";
  const vertical = item.type !== "product_service_video";
  return [
    `${vertical ? "Vertical 9:16 short-form" : "Cinematic 16:9"} live-action lifestyle commercial for ${business}.`,
    offering ? `The business offers: ${offering}.` : "",
    brand?.icp ? `Featuring real people who match this audience: ${String(brand.icp).slice(0, 200)}.` : "",
    `Story beats to show visually: ${beats}`,
    `Style: photoreal handheld and smooth gimbal shots, natural daylight, shallow depth of field, authentic candid people, ${
      vertical ? "fast cuts every 1-2 seconds" : "2-3 quick scene cuts"
    }, colour grade matching a ${tone} brand feel.`,
    `Include natural ambient sound and an upbeat background music bed. No speech or voice-over.`,
    `The picture must contain no text of any kind: no subtitles, no captions, no lower-third titles, no signs or labels with readable lettering, no watermarks, no logos, no on-screen words or numbers. Keep the lower third of the frame clear.`,
    SAFETY_IMAGE_SUFFIX.trim(),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Turns a marked-up video script into clean narration text for text-to-speech. */
export function narrationFromScript(script: string, fallback: string): string {
  const cleaned = script
    .replace(/\[(HOOK|BODY|CTA)\]/gi, " ")
    .replace(/\((?:[^()]*)\)/g, " ")
    .replace(/^\s*(?:SHOT|VISUAL|B-ROLL|ON SCREEN|TEXT|CUT TO)\s*[:\-].*$/gim, " ")
    .replace(/[*_#>`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 20 ? cleaned.slice(0, 4000) : fallback.slice(0, 4000);
}
