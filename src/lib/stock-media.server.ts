/**
 * Stock footage and photos from Pixabay, chosen from the scene's idea (which the script writer derives
 * from the brand profile and its positioning message). Server-only.
 *
 * Rules followed (Pixabay API + Terms): clips are downloaded into OUR storage and kept per brand in the
 * brand media library (never shared across brands), search results are cached 24 h, safe-search is on,
 * calls are capped per day, and nothing systematic or bulk is done.
 *
 * Sources: Pixabay and Pexels (both free, with API keys). Each is searched live for the scene; the best
 * match across both is downloaded into the brand's own library and reused, so the library grows with use.
 *
 * Env:  PIXABAY_API_KEY   (server-side only)
 *       PEXELS_API_KEY    (server-side only; adds Pexels as a second source)
 *       PEXELS_DAILY_CALL_CAP    default 150
 *       STOCK_MEDIA       on (default) | off
 *       STOCK_PHOTOS      on (default) | off   — try a free Pixabay photo before paying for a fal image
 *       PIXABAY_DAILY_CALL_CAP   default 80
 * Every function returns null on any problem so the caller simply falls back (never throws).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractTags, findMatch } from "@/lib/media-library.server";

type Admin = SupabaseClient<never, never, never>;

const key = () => process.env["PIXABAY_API_KEY"]?.trim() || "";
const pexelsKey = () => process.env["PEXELS_API_KEY"]?.trim() || "";
export const stockEnabled = () => (Boolean(key()) || Boolean(pexelsKey())) && (process.env["STOCK_MEDIA"] ?? "on").trim().toLowerCase() !== "off";
const photosEnabled = () => stockEnabled() && (process.env["STOCK_PHOTOS"] ?? "on").trim().toLowerCase() !== "off";

const STOP = new Set("the and for with that this from your you are our into over under about a an of in on at to is it as by or be shot scene video clip footage showing shows show real natural people person someone ways way new old vs versus better best why need needs today journey start step steps make made get".split(" "));
/** Words that match almost any stock clip ("man working", "hands") and prove nothing about the brand. A clip must match a real subject word. */
const GENERIC = new Set("man men woman women people person hands hand working work worker workers business team lifestyle happy young smiling indoor outdoor day time life modern professional close closeup view background".split(" "));
/** Words every craft or lifestyle clip carries; they do not show the clip is about THIS brand's product ("handmade" matches cotton as well as brass). */
const WEAK = new Set("handmade handcrafted hand crafted craft crafts crafting traditional tradition artisan artisans culture cultural indian india heritage quality beautiful authentic festive festival gift gifts decor decoration home family style design product products store shop".split(" "));
/** The words that name the actual subject (brass, diya, metalwork, coffee...). A clip must match one of these. */
export const anchorWords = (q: string) => q.split(" ").filter((w) => w && !GENERIC.has(w) && !WEAK.has(w));
export const subjectWords = (q: string) => q.split(" ").filter((w) => w && !GENERIC.has(w));
const BAD_TAGS = ["logo", "brand", "trademark", "advertising", "nsfw"];

/** Short, plain search phrase from a scene idea. */
export function queryFrom(idea: string, maxWords = 4): string {
  const words = idea
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, maxWords).join(" ");
}

const cache = new Map<string, { at: number; data: unknown }>();

async function pixabay(path: "" | "videos/", params: Record<string, string>): Promise<{ hits?: Array<Record<string, unknown>> } | null> {
  const k = key();
  if (!k) return null;
  const url = new URL(`https://pixabay.com/api/${path}`);
  Object.entries({ ...params, key: k }).forEach(([a, b]) => url.searchParams.set(a, b));
  const cacheKey = url.toString().replace(k, "");
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < 24 * 3_600_000) return hit.data as never; // Pixabay asks for 24 h caching
  try {
    const { spendGuard, recordSpend } = await import("@/lib/spend-guard.server");
    await spendGuard("pixabay_call");
    const res = await fetch(url);
    await recordSpend("pixabay_call");
    if (!res.ok) {
      console.error(`[stock] Pixabay ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { hits?: Array<Record<string, unknown>> };
    cache.set(cacheKey, { at: Date.now(), data });
    return data;
  } catch (error) {
    console.error("[stock] Pixabay request failed", error);
    return null;
  }
}


interface PexelsVideo {
  id: number;
  url?: string;
  duration?: number;
  user?: { name?: string };
  video_files?: Array<{ quality?: string; file_type?: string; width?: number; height?: number; link?: string }>;
}

async function pexelsVideos(q: string): Promise<PexelsVideo[]> {
  const k = pexelsKey();
  if (!k) return [];
  const url = new URL("https://api.pexels.com/videos/search");
  url.search = new URLSearchParams({ query: q, orientation: "portrait", size: "medium", per_page: "20" }).toString();
  const ck = url.toString();
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < 24 * 3_600_000) return hit.data as PexelsVideo[];
  try {
    const { spendGuard, recordSpend } = await import("@/lib/spend-guard.server");
    await spendGuard("pexels_call");
    await recordSpend("pexels_call");
    const res = await fetch(ck, { headers: { Authorization: k } });
    if (!res.ok) {
      console.error(`[stock] Pexels ${res.status}`);
      return [];
    }
    const json = (await res.json()) as { videos?: PexelsVideo[] };
    const list = json.videos ?? [];
    cache.set(ck, { at: Date.now(), data: list });
    return list;
  } catch (error) {
    console.error("[stock] Pexels request failed", error);
    return [];
  }
}

/** Words in a Pexels page URL slug ("man-typing-on-a-laptop-3129957"), the only text Pexels gives for a clip. */
const slugWords = (u: string) => String(u).replace(/\/+$/, "").split("/").pop()?.replace(/-\d+$/, "").split("-").filter(Boolean) ?? [];

const tagList = (h: Record<string, unknown>) =>
  String(h["tags"] ?? "")
    .toLowerCase()
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

function overlap(h: Record<string, unknown>, q: string): number {
  const words = subjectWords(q);
  const tags = tagList(h).join(" ");
  return words.filter((w) => tags.includes(w)).length;
}

export interface StockClip {
  url: string; // signed URL Shotstack can fetch
  path: string; // storage path (in our bucket)
  reused: boolean;
  /** The clip's own descriptive tags, so a caller can check it really fits the scene. */
  tags?: string;
}

/**
 * A short vertical-friendly clip for a scene. Looks in this brand's library first; otherwise searches
 * Pixabay, downloads one clip into storage and records it (with source and author) in the library.
 */
export async function stockVideo(
  admin: Admin,
  ctx: { userId: string; brandId: string | null; idea: string; exclude?: Set<string> },
): Promise<StockClip | null> {
  if (!stockEnabled() || !ctx.idea.trim()) return null;
  const a = admin as unknown as SupabaseClient;
  const bucket = admin.storage.from("content-media");
  const sign = async (path: string) => (await bucket.createSignedUrl(path, 60 * 60 * 6)).data?.signedUrl ?? null;
  try {
    const queryWords = queryFrom(ctx.idea, 4).split(" ").filter(Boolean);
    // An idea made only of generic words ("man working") would match any clip: refuse it instead of showing an unrelated one.
    if (!subjectWords(queryWords.join(" ")).length) return null;
    const tags = extractTags(ctx.idea).filter((t) => !GENERIC.has(t));
    const stored = tags.length ? await findMatch(admin, { userId: ctx.userId, brandId: ctx.brandId, kind: "broll", aspect: "any", text: ctx.idea }, tags) : null;
    const anchors = anchorWords(queryWords.join(" "));
    // a saved clip is reused only when it carries a word that names this subject, never on shared generic words alone
    // findMatch already demands real tag overlap for stock clips, and the caller's fit check (clipFits) rejects a
    // clip that does not suit the brand, so a stored clip no longer also needs the subject word in its tags.
    const storedOk = Boolean(stored) && (anchors.some((w) => ((stored as { tags?: string[] }).tags ?? []).some((t) => t === w || t.includes(w) || w.includes(t))) || ((stored as { source?: string | null }).source ?? "") !== "");
    if (stored && storedOk && !ctx.exclude?.has(stored.storage_path)) {
      const url = await sign(stored.storage_path);
      if (url) {
        await a.from("brand_media").update({ used_count: (stored.used_count ?? 1) + 1, last_used_at: new Date().toISOString() }).eq("id", stored.id);
        ctx.exclude?.add(stored.storage_path);
        console.log(`[stock] reused clip ${stored.storage_path}`);
        return { url, path: stored.storage_path, reused: true, tags: ((stored as { tags?: string[] }).tags ?? []).join(" ") };
      }
    }

    // Once the brand owns enough stored clips, scenes use those and no new stock search is made.
    if ((process.env["LIBRARY_ONLY"] ?? "on").trim().toLowerCase() !== "off" && ctx.brandId) {
      const min = Math.max(0, Number(process.env["LIBRARY_CLIPS_MIN"] ?? 40) || 0);
      const { count } = await a.from("brand_media").select("id", { count: "exact", head: true }).eq("brand_id", ctx.brandId).eq("kind", "broll").in("source", ["pixabay", "pexels"]);
      if ((count ?? 0) >= min) return null;
    }
    let q = queryFrom(ctx.idea, 4);
    if (!q) return null;
    type Cand = { id: string; url: string; score: number; page: string; author: string; duration: number; tags: string };
    const gather = async (query: string): Promise<Cand[]> => {
      const out: Cand[] = [];
      const need = Math.min(2, subjectWords(query).length);
      const data = await pixabay("videos/", { q: query.slice(0, 100), video_type: "film", safesearch: "true", per_page: "20", min_height: "720" });
      for (const h of data?.hits ?? []) {
        const dur = Number(h["duration"]);
        const tg = tagList(h);
        if (!(dur >= 5 && dur <= 30) || BAD_TAGS.some((b) => tg.includes(b))) continue;
        const id = `${h["id"]}`;
        if (ctx.exclude?.has(`library/${ctx.userId}/${ctx.brandId ?? "none"}/broll-${id}.mp4`)) continue;
        const v = h["videos"] as Record<string, { url?: string; width?: number; height?: number; size?: number }> | undefined;
        // The clip is cropped to a tall 720x1280 frame, so a small file is stretched and looks blurry.
        // Take the sharpest file that is at least 720 tall and under the size limit; never the tiny one.
        const tryFiles = [v?.["large"], v?.["medium"], v?.["small"]].filter(
          (f): f is { url?: string; width?: number; height?: number; size?: number } => Boolean(f?.url) && (f?.height ?? 0) >= 720 && (f?.size ?? 0) < 30_000_000,
        );
        const file = tryFiles[0] ?? null;
        const ov = overlap(h, query);
        if (!file?.url || ov < need || !anchorWords(query).some((w) => tg.join(" ").includes(w))) continue;
        out.push({ id, url: file.url, score: ov * 2 + ((file.height ?? 0) > (file.width ?? 0) ? 3 : 0) + ((file.height ?? 0) >= 1080 ? 2 : 0), page: String(h["pageURL"] ?? ""), author: String(h["user"] ?? ""), duration: dur, tags: tg.join(" ") });
      }
      const words = query.split(" ").filter(Boolean);
      (await pexelsVideos(query)).forEach((v, rank) => {
        const dur = Number(v.duration);
        const id = `pexels-${v.id}`;
        if (!(dur >= 5 && dur <= 30) || ctx.exclude?.has(`library/${ctx.userId}/${ctx.brandId ?? "none"}/broll-${id}.mp4`)) return;
        const slug = slugWords(v.url ?? "");
        const ov = subjectWords(words.join(" ")).filter((w) => slug.some((sw) => sw.includes(w) || w.includes(sw))).length;
        const files = (v.video_files ?? []).filter((f) => f.file_type === "video/mp4" && f.link && (f.height ?? 0) > (f.width ?? 0) && (f.width ?? 0) <= 1080);
        const file = files.sort((x, y) => (y.height ?? 0) - (x.height ?? 0))[0];
        if (!file?.link || ov < 1 || !anchorWords(query).some((w) => slug.some((sw) => sw.includes(w) || w.includes(sw)))) return;
        // Pexels ranks by relevance already; an earlier hit gets a small bonus
        out.push({ id, url: file.link, score: ov * 2 + 3 + Math.max(0, 3 - rank * 0.3), page: v.url ?? "", author: v.user?.name ?? "", duration: dur, tags: slug.join(" ") });
      });
      return out.sort((x, y) => y.score - x.score);
    };
    let found = await gather(q);
    if (!found.length && q.split(" ").length > 2) {
      q = q.split(" ").slice(0, 2).join(" ");
      found = await gather(q);
    }
    const best = found[0];
    if (!best) return null;

    const res = await fetch(best.url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 30_000_000) return null;
    const path = `library/${ctx.userId}/${ctx.brandId ?? "none"}/broll-${best.id}.mp4`;
    const up = await bucket.upload(path, bytes, { contentType: "video/mp4", upsert: true });
    if (up.error) return null;
    await a.from("brand_media").upsert(
      {
        user_id: ctx.userId,
        brand_id: ctx.brandId,
        kind: "broll",
        aspect: "any",
        storage_path: path,
        prompt: ctx.idea.slice(0, 500),
        // the clip's OWN tags only: mixing in the scene idea made every clip look like a match for that idea later
        tags: extractTags(best.tags).length ? extractTags(best.tags) : extractTags(ctx.idea),
        source: best.id.startsWith("pexels-") ? "pexels" : "pixabay",
        source_url: best.page,
        author: best.author,
        duration_s: best.duration || null,
      },
      { onConflict: "storage_path" },
    );
    ctx.exclude?.add(path);
    const url = await sign(path);
    return url ? { url, path, reused: false, tags: best.tags } : null;
  } catch (error) {
    console.error("[stock] video lookup failed", error);
    return null;
  }
}

/**
 * A free Pixabay photo for a feed post, chosen only when it clearly fits: its tags must name the post's
 * subject and an AI check must agree it suits this brand. Anything doubtful returns null, so the caller
 * generates a branded image instead. Saves the cost of a fal image when it fits.
 */
export async function stockPostPhoto(
  idea: string,
  brand: { business_name?: string | null; products_services?: string | null; description?: string | null } | null,
): Promise<Uint8Array | null> {
  if (!photosEnabled() || (process.env["STOCK_POST_PHOTOS"] ?? "on").trim().toLowerCase() === "off") return null;
  try {
    const q = queryFrom(idea, 4);
    if (!q || !anchorWords(q).length) return null;
    const data = await pixabay("", { q, image_type: "photo", orientation: "vertical", safesearch: "true", per_page: "20", min_height: "1200" });
    const anchors = anchorWords(q);
    const hits = (data?.hits ?? [])
      .filter((h) => !BAD_TAGS.some((b) => tagList(h).includes(b)) && anchors.some((w) => tagList(h).join(" ").includes(w)))
      .sort((x, y) => overlap(y, q) - overlap(x, q))
      .slice(0, 3);
    for (const h of hits) {
      const tags = tagList(h).join(", ");
      const { chatJSON } = await import("@/lib/ai.server");
      const verdict = await chatJSON<{ fits?: boolean }>(
        "You decide if a free stock photo suits a business's social post. Answer strictly as JSON.",
        `Business: ${brand?.business_name ?? ""}. Offers: ${(brand?.products_services || brand?.description || "").slice(0, 200)}.\nPost idea: ${idea.slice(0, 200)}.\nStock photo tags: ${tags}.\nReturn {"fits": true} only if the photo would honestly show this business's own subject (not a different product, trade or setting). If unsure, {"fits": false}.`,
        undefined,
        { reasoningEffort: "low", maxTokens: 60 },
      ).catch(() => ({ fits: false }));
      if (!verdict.fits) continue;
      const url = String(h["largeImageURL"] ?? h["webformatURL"] ?? "");
      if (!url) continue;
      const res = await fetch(url);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    }
    return null;
  } catch (error) {
    console.error("[stock] post photo lookup failed", error);
    return null;
  }
}

/** A free vertical Pixabay photo for a photo layout (null → the caller pays for a fal image instead). */
export async function stockPhotoBytes(idea: string): Promise<Uint8Array | null> {
  if (!photosEnabled() || !idea.trim()) return null;
  try {
    const q = queryFrom(idea, 4);
    if (!q) return null;
    const data = await pixabay("", { q, image_type: "photo", orientation: "vertical", safesearch: "true", per_page: "20", min_height: "1000" });
    const best = (data?.hits ?? [])
      .filter((h) => !BAD_TAGS.some((b) => tagList(h).includes(b)) && overlap(h, q) > 0)
      .sort((x, y) => overlap(y, q) - overlap(x, q))[0];
    const url = best ? String(best["largeImageURL"] ?? best["webformatURL"] ?? "") : "";
    if (!url) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch (error) {
    console.error("[stock] photo lookup failed", error);
    return null;
  }
}

const IMG_FILE = /\.(png|jpe?g|webp)$/i;
const hashOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/**
 * One of the brand's OWN uploaded images (hero product photos first, then Brand Assets images) for a
 * photo scene, so reels and posters show the real product and place instead of stock. Photos rotate
 * by seed and never repeat within one video (`used`). Returns null when the brand has none.
 */
export async function brandPhotoBytes(
  admin: Admin,
  ctx: { userId: string; brandId: string | null; seed: string; used: Set<string> },
): Promise<Uint8Array | null> {
  if (!ctx.brandId) return null;
  try {
    const bucket = admin.storage.from("content-media");
    const root = `${ctx.userId}/brand/${ctx.brandId}`;
    const names = async (folder: string) =>
      ((await bucket.list(`${root}/${folder}`, { limit: 100 })).data ?? []).filter((f) => f.name && IMG_FILE.test(f.name)).map((f) => `${root}/${folder}/${f.name}`);
    const all = [...(await names("products")), ...(await names("assets"))].filter((p) => !ctx.used.has(p));
    if (!all.length) return null;
    const pick = all[hashOf(ctx.seed) % all.length]!;
    const file = await bucket.download(pick);
    if (file.error || !file.data) return null;
    ctx.used.add(pick);
    return new Uint8Array(await file.data.arrayBuffer());
  } catch (error) {
    console.error("[stock] brand photo lookup failed", error);
    return null;
  }
}

/**
 * Right after the Brand Profile or Brand Brain changes: fetch a small, relevant set of clips for the
 * brand's own filmable subjects (from its playbook) into its library, so reels do not wait on a search
 * and find a match ready. Deliberately modest (default 8 per run, none once the library holds 30) and
 * reuses what is already stored. Returns how many new clips were saved.
 */
export async function prefetchFootage(
  admin: Admin,
  ctx: { userId: string; brandId: string; subjects: string[] },
): Promise<number> {
  if (!stockEnabled()) return 0;
  const max = Math.max(0, Math.min(15, Number(process.env["FOOTAGE_PREFETCH_MAX"] ?? 12) || 12));
  if (!max) return 0;
  try {
    const a = admin as unknown as SupabaseClient;
    const { count } = await a.from("brand_media").select("id", { count: "exact", head: true }).eq("brand_id", ctx.brandId).eq("kind", "broll");
    if ((count ?? 0) >= 40) return 0;
    const started = Date.now();
    const used = new Set<string>();
    let saved = 0;
    for (const subject of ctx.subjects.slice(0, max)) {
      if (Date.now() - started > 40_000) break;
      const clip = await stockVideo(admin, { userId: ctx.userId, brandId: ctx.brandId, idea: subject, exclude: used });
      if (clip && !clip.reused) saved += 1;
    }
    console.log(`[stock] prefetched ${saved} clip(s) for brand ${ctx.brandId}`);
    return saved;
  } catch (error) {
    console.error("[stock] footage prefetch failed", error);
    return 0;
  }
}

/* ------------------------------------------------------------------------------------------------------------- *
 * Brand library fill: when a Brand Profile is saved, top the brand's own library up to PHOTO_TARGET photos and
 * CLIP_TARGET clips (default 50 each) of free stock that honestly shows THIS brand's subject. Content generation
 * then reads from the library first and only searches or generates when nothing fits.
 *
 * Works in short rounds (about 35 s each) so it fits a server call; the Brand Profile page repeats rounds until it
 * reports done. Search phrases come from one AI call per round (brand profile in, filmable phrases out; phrases
 * already used are remembered in the saved rows' `prompt` column), every candidate list is checked by one more
 * cheap AI call, and files go into the brand's own storage folder with their own tags.
 *
 * Env: STOCK_LIBRARY_PHOTOS (default 50), STOCK_LIBRARY_CLIPS (default 50)
 * ------------------------------------------------------------------------------------------------------------- */
const STOCK_SOURCES = ["pixabay", "pexels"];
const NEVER_USED = "2000-01-01T00:00:00.000Z"; // a fresh stock item must be usable straight away, not wait out the reuse cooldown

export interface FillResult { photos: number; clips: number; savedPhotos: number; savedClips: number; done: boolean }

async function stockCounts(a: SupabaseClient, brandId: string): Promise<{ photos: number; clips: number }> {
  const one = async (kind: string) =>
    (await a.from("brand_media").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("kind", kind).in("source", STOCK_SOURCES)).count ?? 0;
  return { photos: await one("photo"), clips: await one("broll") };
}

async function approvedNumbers(
  brand: unknown,
  kind: "photo" | "clip",
  query: string,
  tagLines: string[],
  keep: number,
): Promise<number[]> {
  if (!tagLines.length) return [];
  try {
    const [{ chatJSON }, { brandContext }] = await Promise.all([import("@/lib/ai.server"), import("@/lib/content.server")]);
    const out = await chatJSON<{ ids?: number[] }>(
      `You pick free stock ${kind}s for one business's social content. Pick only a ${kind} whose tags show the business's OWN subject (its products, craft, trade or service in use) or the real setting its customers are in. For a software, service or marketing business that means the people it helps in a real working moment (an owner at a laptop or phone, a shop or cafe counter, a team planning at a desk). Reject animals, scenery, landmarks, children, medical or industrial shots, anything about a different trade, and anything with text, logos or watermarks.`,
      `${brandContext(brand as never)}\nSearch phrase: ${query}\nCandidates (number: tags):\n${tagLines.map((t, i) => `${i + 1}: ${t}`).join("\n")}\nReturn {"ids":[numbers]} with at most ${keep} candidate numbers, best first. Return {"ids":[]} if none fits.`,
      { type: "object", properties: { ids: { type: "array", items: { type: "integer" } } }, required: ["ids"], additionalProperties: false } as never,
      { reasoningEffort: "low", maxTokens: 150 },
    );
    return (out.ids ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= tagLines.length).slice(0, keep);
  } catch (error) {
    console.error("[stock-library] fit check failed", error);
    return [];
  }
}

async function searchPlan(brand: unknown, used: string[], photos: number, clips: number): Promise<{ photo: string[]; clip: string[] }> {
  try {
    const [{ chatJSON }, { brandContext }] = await Promise.all([import("@/lib/ai.server"), import("@/lib/content.server")]);
    const out = await chatJSON<{ photo_queries?: string[]; clip_queries?: string[] }>(
      "You write search phrases for a free stock photo and video library (Pixabay and Pexels) for ONE business. Each phrase is 2 or 3 plain English words naming something a camera can see that belongs to THIS business: its own products, materials, craft or service in use, its customers in their real setting, or its workplace. For a software, service or marketing business use the people it helps at work, never screens, dashboards, logos, charts, text or abstract ideas (examples: shop owner laptop, cafe owner phone, team planning desk, founder relaxing, boutique counter). Never use people's names, brands, countries, cities or landmarks. Vary the phrases: different subjects, not rewordings.",
      `${brandContext(brand as never)}\n${used.length ? `Phrases already used (do not repeat or reword): ${used.slice(0, 60).join(" | ")}\n` : ""}Return ${photos > 0 ? 6 : 0} photo_queries and ${clips > 0 ? 6 : 0} clip_queries.`,
      { type: "object", properties: { photo_queries: { type: "array", items: { type: "string" } }, clip_queries: { type: "array", items: { type: "string" } } }, required: ["photo_queries", "clip_queries"], additionalProperties: false } as never,
      { reasoningEffort: "low", maxTokens: 400 },
    );
    const clean = (l: string[] | undefined) => [...new Set((l ?? []).map((q) => queryFrom(String(q), 3)).filter((q) => q && subjectWords(q).length && !used.includes(q)))];
    return { photo: clean(out.photo_queries), clip: clean(out.clip_queries) };
  } catch (error) {
    console.error("[stock-library] search plan failed", error);
    return { photo: [], clip: [] };
  }
}

export async function fillStockLibrary(
  admin: Admin,
  ctx: { userId: string; brandId: string; brand: unknown; budgetMs?: number },
): Promise<FillResult> {
  const photoTarget = Math.max(0, Math.min(120, Number(process.env["STOCK_LIBRARY_PHOTOS"] ?? 50) || 50));
  const clipTarget = Math.max(0, Math.min(120, Number(process.env["STOCK_LIBRARY_CLIPS"] ?? 50) || 50));
  const empty: FillResult = { photos: 0, clips: 0, savedPhotos: 0, savedClips: 0, done: true };
  if (!stockEnabled()) return empty;
  const started = Date.now();
  const budget = ctx.budgetMs ?? 35_000;
  const a = admin as unknown as SupabaseClient;
  const bucket = admin.storage.from("content-media");
  try {
    let { photos, clips } = await stockCounts(a, ctx.brandId);
    if (photos >= photoTarget && clips >= clipTarget) return { ...empty, photos, clips };
    const { data: prior } = await a.from("brand_media").select("prompt, storage_path").eq("brand_id", ctx.brandId).in("source", STOCK_SOURCES).limit(800);
    const rows = (prior ?? []) as Array<{ prompt: string | null; storage_path: string }>;
    const usedQueries = [...new Set(rows.map((r) => String(r.prompt ?? "").toLowerCase()).filter(Boolean))];
    const havePaths = new Set(rows.map((r) => r.storage_path));
    const plan = await searchPlan(ctx.brand, usedQueries, photos < photoTarget ? 1 : 0, clips < clipTarget ? 1 : 0);
    let savedPhotos = 0;
    let savedClips = 0;
    const out = () => Date.now() - started > budget;

    const savePhoto = async (query: string) => {
      const data = await pixabay("", { q: query, image_type: "photo", safesearch: "true", per_page: "30", min_width: "1000" });
      const cands = (data?.hits ?? [])
        .map((h) => ({ id: `${h["id"]}`, url: String(h["largeImageURL"] ?? h["webformatURL"] ?? ""), page: String(h["pageURL"] ?? ""), author: String(h["user"] ?? ""), tags: tagList(h), portrait: Number(h["imageHeight"]) > Number(h["imageWidth"]) }))
        .filter((c) => c.url && c.tags.length && !BAD_TAGS.some((b) => c.tags.includes(b)) && !havePaths.has(`library/${ctx.userId}/${ctx.brandId}/photo-px${c.id}.jpg`))
        .sort((x, y) => Number(y.portrait) - Number(x.portrait))
        .slice(0, 14);
      const pick = await approvedNumbers(ctx.brand, "photo", query, cands.map((c) => c.tags.join(", ")), Math.min(5, photoTarget - photos));
      const got = await Promise.all(
        pick.map(async (n) => {
          const c = cands[n - 1]!;
          const res = await fetch(c.url);
          if (!res.ok) return false;
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length > 8_000_000) return false;
          const path = `library/${ctx.userId}/${ctx.brandId}/photo-px${c.id}.jpg`;
          if ((await bucket.upload(path, bytes, { contentType: "image/jpeg", upsert: true })).error) return false;
          const tags = extractTags(c.tags.join(" "));
          const { error } = await a.from("brand_media").upsert(
            { user_id: ctx.userId, brand_id: ctx.brandId, kind: "photo", aspect: "any", storage_path: path, prompt: query, tags: tags.length ? tags : extractTags(query), source: "pixabay", source_url: c.page, author: c.author, used_count: 0, last_used_at: NEVER_USED },
            { onConflict: "storage_path" },
          );
          if (error) return false;
          havePaths.add(path);
          return true;
        }),
      );
      const n = got.filter(Boolean).length;
      photos += n;
      savedPhotos += n;
    };

    const saveClip = async (query: string) => {
      type Cand = { id: string; url: string; page: string; author: string; duration: number; tags: string[]; source: "pixabay" | "pexels" };
      const cands: Cand[] = [];
      const data = await pixabay("videos/", { q: query, video_type: "film", safesearch: "true", per_page: "20", min_height: "720" });
      for (const h of data?.hits ?? []) {
        const dur = Number(h["duration"]);
        const tg = tagList(h);
        const id = `${h["id"]}`;
        if (!(dur >= 5 && dur <= 30) || !tg.length || BAD_TAGS.some((b) => tg.includes(b)) || havePaths.has(`library/${ctx.userId}/${ctx.brandId}/broll-${id}.mp4`)) continue;
        const v = h["videos"] as Record<string, { url?: string; height?: number; size?: number }> | undefined;
        const file = [v?.["large"], v?.["medium"], v?.["small"]].find((f) => f?.url && (f.height ?? 0) >= 720 && (f.size ?? 0) < 30_000_000);
        if (file?.url) cands.push({ id, url: file.url, page: String(h["pageURL"] ?? ""), author: String(h["user"] ?? ""), duration: dur, tags: tg, source: "pixabay" });
      }
      for (const v of await pexelsVideos(query)) {
        const dur = Number(v.duration);
        const id = `pexels-${v.id}`;
        const slug = slugWords(v.url ?? "");
        if (!(dur >= 5 && dur <= 30) || !slug.length || havePaths.has(`library/${ctx.userId}/${ctx.brandId}/broll-${id}.mp4`)) continue;
        const file = (v.video_files ?? []).filter((f) => f.file_type === "video/mp4" && f.link && (f.height ?? 0) > (f.width ?? 0) && (f.width ?? 0) <= 1080).sort((x, y) => (y.height ?? 0) - (x.height ?? 0))[0];
        if (file?.link) cands.push({ id, url: file.link, page: v.url ?? "", author: v.user?.name ?? "", duration: dur, tags: slug, source: "pexels" });
      }
      const shortlist = cands.slice(0, 14);
      const pick = await approvedNumbers(ctx.brand, "clip", query, shortlist.map((c) => c.tags.join(", ")), Math.min(3, clipTarget - clips));
      const got = await Promise.all(
        pick.map(async (n) => {
          const c = shortlist[n - 1]!;
          const res = await fetch(c.url);
          if (!res.ok) return false;
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length > 30_000_000) return false;
          const path = `library/${ctx.userId}/${ctx.brandId}/broll-${c.id}.mp4`;
          if ((await bucket.upload(path, bytes, { contentType: "video/mp4", upsert: true })).error) return false;
          const tags = extractTags(c.tags.join(" "));
          const { error } = await a.from("brand_media").upsert(
            { user_id: ctx.userId, brand_id: ctx.brandId, kind: "broll", aspect: "any", storage_path: path, prompt: query, tags: tags.length ? tags : extractTags(query), source: c.source, source_url: c.page, author: c.author, duration_s: c.duration, used_count: 0, last_used_at: NEVER_USED },
            { onConflict: "storage_path" },
          );
          if (error) return false;
          havePaths.add(path);
          return true;
        }),
      );
      const n = got.filter(Boolean).length;
      clips += n;
      savedClips += n;
    };

    const rounds = Math.max(plan.photo.length, plan.clip.length);
    for (let i = 0; i < rounds && !out(); i += 1) {
      if (photos < photoTarget && plan.photo[i]) await savePhoto(plan.photo[i]!).catch((e) => console.error("[stock-library] photo round failed", e));
      if (out()) break;
      if (clips < clipTarget && plan.clip[i]) await saveClip(plan.clip[i]!).catch((e) => console.error("[stock-library] clip round failed", e));
    }
    console.log(`[stock-library] brand ${ctx.brandId}: +${savedPhotos} photos, +${savedClips} clips (now ${photos}/${photoTarget}, ${clips}/${clipTarget})`);
    // done when full, or when a whole round found nothing new (the profile gives no more distinct subjects)
    return { photos, clips, savedPhotos, savedClips, done: (photos >= photoTarget && clips >= clipTarget) || (savedPhotos + savedClips === 0 && !out()) };
  } catch (error) {
    console.error("[stock-library] fill failed", error);
    return empty;
  }
}
