import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  createVideoJob,
  downloadVideoBytes,
  generateImageBytes,
  getVideoJob,
} from "@/lib/ai.server";
import {
  imagePromptFor,
  aspectForType,
  videoPromptFor,
  CONTENT_TYPES,
  VIDEO_TYPES,
  SHARED_IMAGE_TYPES,
  SHARED_VIDEO_TYPES,
  sharedVideoPath,
} from "@/lib/content.server";
import { loadBrand } from "@/lib/brand.server";
import { posterComposerEnabled } from "@/lib/content.server";

/** Brand text, colours and logo link for the branded explainer video (only used with VIDEO_PROVIDER=shotstack). */
async function explainerInputFor(
  admin: AdminClient,
  item: { id: string; type: string; title: string; summary: string | null; image_prompt: string | null; video_script?: string | null; scheduled_date?: string | null },
  brand: Record<string, unknown> | null,
  owner: { userId: string; brandId: string | null } = { userId: "", brandId: null },
) {
  let logoUrl: string | null = null;
  const logoPath = String(brand?.["logo_url"] ?? "");
  if (logoPath) {
    const { data } = await admin.storage.from("content-media").createSignedUrl(logoPath, 60 * 60 * 6);
    logoUrl = data?.signedUrl ?? null;
  }
  const language = (await import("@/lib/languages")).pickVideoLanguage(String(brand?.["languages"] ?? ""), item.scheduled_date ?? item.id, (item as { type?: string }).type);
  try {
    const { data } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
    const meta = ((data as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
    await admin.from("content_items").update({ style_meta: { ...meta, voice_language: language } } as never).eq("id", item.id);
  } catch { /* best effort */ }
  const input = {
    item,
    userId: owner.userId || undefined,
    brandId: owner.brandId,
    brandName: String(brand?.["business_name"] ?? ""),
    website: String(brand?.["website"] ?? ""),
    colors: (brand?.["brand_colors"] as Record<string, string> | null) ?? null,
    logoUrl,
    logoTone: await (await import("@/lib/logo-tone.server")).logoTone(logoUrl),
    ...(await (async () => { const v = await (await import("@/lib/logo-tone.server")).logoVariants(admin, { userId: owner.userId, brandId: owner.brandId }, logoUrl); return { logoInk: v.ink, logoWhite: v.white, logoRatio: v.ratio }; })()),
    language,
    voiceStyle: String(brand?.["voice_style"] ?? ""),
    photoPrompt: imagePromptFor(
      { type: item.type, title: item.title, summary: item.summary ?? "", image_prompt: "" },
      brand as never,
    ),
  };
  const { prepareScenes } = await import("@/lib/explainer.server");
  const scenes = await prepareScenes(admin, input, brand, item.video_script ?? "");
  return { ...input, scenes };
}

/**
 * One of the brand's OWN uploaded images (Brand Profile > Brand assets and product photos) for a poster or cover,
 * so posts show the real product and screens instead of a made-up picture. Used for OWN_PHOTO_SHARE percent of the
 * cards (default 70), chosen by the card's id, so the rest still get a fresh photo. Returns null when the brand has none.
 */
/** Photos that came from the brand's own uploads (so the poster frames them instead of cropping). */
const OWN_PHOTOS = new WeakSet<Uint8Array>();

async function assetPhoto(admin: AdminClient, item: { id: string; user_id: string; brand_id: string | null }): Promise<Uint8Array | null> {
  try {
    const share = Math.max(0, Math.min(100, Number(process.env["OWN_PHOTO_SHARE"] ?? 70) || 70));
    let h = 0;
    for (const ch of item.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    if (h % 100 >= share) return null;
    const { brandPhotoBytes } = await import("@/lib/stock-media.server");
    const own = await brandPhotoBytes(admin as never, { userId: item.user_id, brandId: item.brand_id, seed: item.id, used: new Set() });
    if (own) OWN_PHOTOS.add(own);
    return own;
  } catch {
    return null;
  }
}

/** True when the planner chose a type-only template (no photo needed, so no image is generated). */
async function templateNeedsNoPhoto(admin: AdminClient, itemId: string): Promise<boolean> {
  try {
    const { data } = await admin.from("content_items").select("style_meta" as never).eq("id", itemId).maybeSingle();
    const tpl = (data as unknown as { style_meta?: { template?: string } | null } | null)?.style_meta?.template;
    if (!tpl) return false;
    const { posterTemplate } = await import("@/lib/poster-templates");
    return posterTemplate(tpl)?.photo === "no";
  } catch {
    return false;
  }
}

/**
 * A photo for a post whose template needs none: the brand's own stored photos only (a close match first, then the
 * best stored one). Never generates, so it costs nothing. Null when the brand has no stored photo.
 */
async function libraryOnlyPhoto(
  admin: AdminClient,
  item: { user_id: string; brand_id?: string | null; title?: string | null; summary?: string | null; image_prompt?: string | null },
  aspect: string,
): Promise<Uint8Array | null> {
  const ctx = {
    userId: item.user_id,
    brandId: item.brand_id ?? null,
    kind: "photo" as const,
    aspect,
    text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}`,
  };
  try {
    const { reuseOrGenerate, bestStoredPhoto } = await import("@/lib/media-library.server");
    const r = await reuseOrGenerate(admin as never, ctx, async () => {
      throw new Error("library-only");
    }).catch(() => null);
    if (r?.reused) return r.bytes;
    return await bestStoredPhoto(admin as never, ctx);
  } catch {
    return null;
  }
}

/** Counts a failed image attempt and keeps the reason on the post (shown in Admin > Brain). Never throws. */
async function noteImageFailure(admin: AdminClient, id: string, error: unknown): Promise<void> {
  try {
    const { data } = await admin.from("content_items").select("style_meta" as never).eq("id", id).maybeSingle();
    const meta = ((data as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
    const tries = (Number(meta["image_tries"]) || 0) + 1;
    const why = (error instanceof Error ? error.message : String(error)).slice(0, 160);
    await admin.from("content_items").update({ style_meta: { ...meta, image_tries: tries, design: `failed (try ${tries}): ${why}` } } as never).eq("id", id);
  } catch {
    /* best effort */
  }
}

/** Records on the post whether its text design was applied, so a plain image is explained, not a mystery. Never throws. */
async function noteDesign(admin: AdminClient, id: string, status: string): Promise<void> {
  try {
    const { data } = await admin.from("content_items").select("style_meta" as never).eq("id", id).maybeSingle();
    const meta = ((data as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
    await admin.from("content_items").update({ style_meta: { ...meta, design: status } } as never).eq("id", id);
  } catch {
    /* best effort */
  }
}

/**
 * Turns the plain AI photo into a designed poster (headline, logo, brand colours).
 * Never throws: if composing fails the plain photo is used so generation keeps working.
 */
async function designPoster(
  admin: AdminClient,
  photo: Uint8Array | null,
  item: { id: string; title?: string | null; summary?: string | null; image_prompt?: string | null },
  brand: Record<string, unknown> | null,
  aspect: string,
): Promise<Uint8Array> {
  if (!posterComposerEnabled() || aspect === "16:9" || aspect === "1:1") {
    await noteDesign(admin, item.id, !posterComposerEnabled() ? "plain: POSTER_COMPOSER is off" : `plain: ${aspect} has no text layout`);
    if (photo) return photo;
    throw new Error("a photo is required for this format");
  }
  try {
    const { composePoster, posterCopyFor } = await import("@/lib/poster.server");
    let logo: { bytes: Uint8Array; mime: string } | null = null;
    const logoPath = String(brand?.["logo_url"] ?? "");
    if (logoPath) {
      const { data: file } = await admin.storage.from("content-media").download(logoPath);
      if (file) {
        const ext = logoPath.split(".").pop()?.toLowerCase();
        logo = {
          bytes: new Uint8Array(await file.arrayBuffer()),
          mime: ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : "image/png",
        };
      }
    }
    // The variety planner stores the chosen template on the item. Fails soft (no column or no
    // value = the classic hash-picked layout), so this also works before the migration is run.
    let template: string | null = null;
    try {
      const { data: styled } = await admin
        .from("content_items")
        .select("style_meta" as never)
        .eq("id", item.id)
        .maybeSingle();
      const meta = (styled as unknown as { style_meta?: { template?: string } | null } | null)?.style_meta;
      template = meta?.template ?? null;
    } catch {
      template = null;
    }
    // A type-only template would hide a stored photo the brand already has: use a photo layout instead
    // (the myth/fact layout keeps its own look). The words stay the same.
    if (photo && template && template !== "myth_fact") {
      const { posterTemplate } = await import("@/lib/poster-templates");
      if (posterTemplate(template)?.photo === "no") {
        const withPhoto = ["hero_gradient", "color_block", "split_photo", "spotlight_chips", "polaroid", "circle_ring"];
        const sum = [...item.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
        template = withPhoto[sum % withPhoto.length]!;
      }
    }
    let fellBack = "";
    const posterCopy = posterCopyFor(item, { website: String(brand?.["website"] ?? ""), whatsapp: String(brand?.["whatsapp_number"] ?? "") });
    const framed = !!photo && OWN_PHOTOS.has(photo);
    const render = (tpl: string | null) =>
      composePoster({
        photo,
        template: tpl,
        framed,
        copy: posterCopy,
        brand: {
          name: String(brand?.["business_name"] ?? ""),
          website: String(brand?.["website"] ?? ""),
          whatsapp: String(brand?.["whatsapp_number"] ?? ""),
          logo,
          colors: (brand?.["brand_colors"] as Record<string, string> | null) ?? null,
        },
        aspect,
        seed: `${item.id}`,
        onFallback: (e, recovered) => {
          fellBack = recovered
            ? `designed (${e instanceof Error ? e.message : String(e)})`.slice(0, 200)
            : `designed (basic layout; main layout failed: ${e instanceof Error ? e.message : String(e)})`.slice(0, 200);
        },
      });
    // Art director: a vision model looks at the finished poster; unreadable text gets one or two redos with a safer layout.
    let designed: Uint8Array;
    if (photo && !framed && process.env["ART_DIRECTOR"] !== "off") {
      const { directPoster, ART_DIRECTOR_SYSTEM, normaliseReview } = await import("@/lib/art-director");
      const { visionJSON } = await import("@/lib/ai.server");
      const directed = await directPoster({
        template,
        seed: item.id,
        render,
        review: async (png) =>
          normaliseReview(
            await visionJSON(
              ART_DIRECTOR_SYSTEM,
              `The poster should say: headline "${posterCopy.headline ?? ""}". Review it now.`,
              [`data:image/png;base64,${Buffer.from(png).toString("base64")}`],
            ),
          ),
      });
      designed = directed.png;
      if (!fellBack) fellBack = directed.note;
      else fellBack = `${fellBack}; ${directed.note}`.slice(0, 200);
      if (directed.rounds > 0 && directed.template) {
        try {
          await admin.from("content_items").update({ style_meta: { template: directed.template } } as never).eq("id", item.id);
        } catch { /* design note only */ }
      }
    } else {
      designed = await render(template);
    }
    await noteDesign(admin, item.id, fellBack || "designed");
    return designed;
  } catch (error) {
    await noteDesign(admin, item.id, `plain: compose failed (${error instanceof Error ? error.message : String(error)})`.slice(0, 200));
    if (!photo) throw error;
    console.error("[poster] composing failed, using the plain photo", error);
    return photo;
  }
}

type AdminClient = SupabaseClient<Database>;

// Items of different brands must never share media: scope sibling lookups to the brand.
const brandOp = (id: string | null | undefined) => (id ? "eq" : "is") as "eq" | "is";

const ACTIVE_LIMIT = 2;
// Kept intentionally tiny: each processVideoQueue call does at most ONE
// image generation now (see below), so a single invocation stays fast
// regardless of the actual Vercel function timeout in effect — which,
// after removing the invalid `functions` glob from vercel.json, is
// whatever this app's Nitro/Vercel preset defaults to (likely 10s on
// Hobby) rather than an explicit 60s. A batch of several slow Pollinations
// calls per call risked the function being killed mid-batch before any
// progress was saved. The client's 4-second poll loop (calendar.tsx) now
// does the batching by calling this repeatedly instead.
// Defaults stay at 1 (safe on any function timeout). With fal, images take a few seconds,
// so these can be raised in Vercel without a code change:
//   IMAGE_BATCH_LIMIT        single images made per background run (default 1)
//   CAROUSEL_SLIDES_PER_CALL carousel slides made per run, in parallel (default 1)
function envInt(name: string, fallback: number, max: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
}
const IMAGE_BATCH_LIMIT = envInt("IMAGE_BATCH_LIMIT", 1, 6);
const CAROUSEL_BATCH_LIMIT = 1;
const CAROUSEL_SLIDES_PER_CALL = envInt("CAROUSEL_SLIDES_PER_CALL", 1, 6);

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Pollinations only allows 1 in-flight image request per IP. Serialize every
// call through here instead of firing them in parallel, and back off/retry
// specifically on 429s instead of failing the item immediately.
/**
 * Looks in the brand media library first; only calls the image provider when no stored photo fits.
 * The raw photo (before the poster layer) is what gets stored, so it can be reused with a new headline.
 */
async function photoFor(
  admin: AdminClient,
  item: { user_id: string; brand_id?: string | null; type: string; title?: string | null; summary?: string | null; image_prompt?: string | null },
  prompt: string,
  aspect: Parameters<typeof generateImageBytes>[1] = "1:1",
  stockBrand?: { business_name?: string | null; products_services?: string | null; description?: string | null } | null,
): Promise<Uint8Array> {
  // The brand's own product photos, restyled into fresh scenes (null when it has none or it is switched off).
  const { productSceneFor } = await import("@/lib/product-scenes.server");
  const scene = await productSceneFor(admin as never, {
    userId: item.user_id,
    brandId: item.brand_id ?? null,
    aspect,
    seed: `${item.type}|${item.title ?? ""}|${item.summary ?? ""}`,
  });
  if (scene) return scene;
  const { reuseOrGenerate, libraryFirst, storedPhotoOnly } = await import("@/lib/media-library.server");
  if (libraryFirst()) {
    const stored = await storedPhotoOnly(admin as never, { userId: item.user_id, brandId: item.brand_id ?? null, kind: "photo", aspect, text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}` });
    if (stored) return stored;
  }
  const result = await reuseOrGenerate(
    admin as never,
    {
      userId: item.user_id,
      brandId: item.brand_id ?? null,
      kind: "photo",
      aspect,
      text: `${item.title ?? ""} ${item.image_prompt ?? ""} ${item.summary ?? ""}`,
    },
    async () => {
      // Same order as single-image posts: a free, relevant stock photo (Pixabay/Pexels) before paying for an AI image.
      if (stockBrand !== undefined) {
        try {
          const { stockPostPhoto } = await import("@/lib/stock-media.server");
          const free = await stockPostPhoto(`${item.title ?? ""} ${item.image_prompt ?? ""}`, stockBrand);
          if (free) return free;
        } catch (error) {
          console.error("[photo] stock search failed, generating instead", error);
        }
      }
      return generateImageWithRetry(prompt, aspect);
    },
  );
  return result.bytes;
}

/**
 * A photo already stored for this piece (style_meta.photo_src, set when a post is sent back to be
 * redrawn). Re-drawing the text over it costs nothing: no image is generated or restyled again.
 */
async function savedPhoto(admin: AdminClient, item: { style_meta?: Record<string, unknown> | null }): Promise<Uint8Array | null> {
  const src = String(item.style_meta?.["photo_src"] ?? "");
  if (!src) return null;
  try {
    const { data } = await admin.storage.from("content-media").download(src);
    return data ? new Uint8Array(await data.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/**
 * One carousel slide, drawn by the app (exact text, brand colours, one consistent look per
 * carousel). Only the cover may carry a photo, taken from the media library first and
 * generated only if nothing fits; every other slide is type-only, so it costs nothing.
 *   CAROUSEL_COVER_PHOTO   on (default) | off   off = no photo at all, zero image cost
 */
export async function renderCarouselSlideBytes(
  admin: AdminClient,
  item: { id: string; user_id: string; brand_id?: string | null },
  brand: Record<string, unknown> | null,
  slides: Array<{ headline?: string; subtext?: string; image_prompt?: string }>,
  index: number,
): Promise<Uint8Array> {
  const { composeCarouselSlide, CAROUSEL_STYLES } = await import("@/lib/poster.server");
  const slide = slides[index] ?? {};

  let logo: { bytes: Uint8Array; mime: string } | null = null;
  const logoPath = String(brand?.["logo_url"] ?? "");
  if (logoPath) {
    const { data: file } = await admin.storage.from("content-media").download(logoPath);
    if (file) {
      const ext = logoPath.split(".").pop()?.toLowerCase();
      logo = {
        bytes: new Uint8Array(await file.arrayBuffer()),
        mime: ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : "image/png",
      };
    }
  }

  let photo: Uint8Array | null = null;
  if (index === 0 && (process.env["CAROUSEL_COVER_PHOTO"] ?? "on").trim().toLowerCase() !== "off") {
    try {
      photo = await photoFor(
        admin,
        {
          user_id: item.user_id,
          brand_id: item.brand_id ?? null,
          type: "carousel",
          title: slide.headline ?? "",
          summary: slide.subtext ?? "",
          image_prompt: slide.image_prompt ?? "",
        },
        imagePromptFor(
          { type: "linkedin_post", title: slide.headline ?? "", summary: slide.subtext ?? "", image_prompt: "" },
          brand as never,
        ),
        "4:5",
        (brand ?? null) as never,
      );
    } catch (error) {
      console.error("[carousel] cover photo unavailable, drawing a type-only cover", error);
    }
  }

  const sum = [...item.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return composeCarouselSlide({
    slide: { headline: slide.headline ?? "", subtext: slide.subtext ?? "" },
    index,
    total: slides.length,
    brand: {
      name: String(brand?.["business_name"] ?? ""),
      website: String(brand?.["website"] ?? ""),
      logo,
      colors: (brand?.["brand_colors"] as Record<string, string> | null) ?? null,
    },
    photo,
    style: CAROUSEL_STYLES[sum % CAROUSEL_STYLES.length]!,
    aspect: aspectForType("carousel"),
  });
}

async function generateImageWithRetry(
  prompt: Parameters<typeof generateImageBytes>[0],
  aspect: Parameters<typeof generateImageBytes>[1] = "1:1",
  maxAttempts = 3,
): Promise<Awaited<ReturnType<typeof generateImageBytes>>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await generateImageBytes(prompt, aspect);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const isRateLimit = message.includes("429") || message.includes("Too Many Requests");
      if (isRateLimit && attempt < maxAttempts) {
        await sleep(3000 * attempt); // 3s, then 6s
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

// Everything except blog (no image at all) and carousel (multiple images,
// handled in its own loop below) goes through the single-image path —
// that includes the 4 video types, whose "image" is their thumbnail.
const SINGLE_IMAGE_TYPES = CONTENT_TYPES.filter((t) => t !== "blog" && t !== "carousel");

export async function processVideoQueue(admin: AdminClient, userId?: string) {
  const videoGenerationEnabled = process.env["VIDEO_GENERATION_ENABLED"] === "true";
  let started = 0;
  let stored = 0;
  let failed = 0;

  if (videoGenerationEnabled) {
    let activeQuery = admin
      .from("content_items")
      .select("id, user_id, brand_id, type, scheduled_date, video_job_id, updated_at")
      .in("type", VIDEO_TYPES)
      .eq("video_status", "generating")
      .is("video_url", null)
      .order("updated_at", { ascending: true })
      .limit(12);
    if (userId) activeQuery = activeQuery.eq("user_id", userId);
    const { data: active, error: activeError } = await activeQuery;
    if (activeError) throw new Error(activeError.message);

    for (const item of active ?? []) {
      if (!item.video_job_id) {
        // A row claimed in the last 10 minutes is being prepared right now (scenes, footage, AI clips take a
        // minute or more before the job id is saved). Resetting it would start a second paid run of the same reel.
        if (Date.now() - new Date(String((item as { updated_at?: string }).updated_at ?? 0)).getTime() < 10 * 60_000) continue;
        // A "waiting" row (generating, no job of its own) is only valid while a
        // sibling in the same group really has a job or a finished file. If none
        // does (the job failed, was deleted, or the state is left over), put it
        // back in the queue so it can submit its own job instead of waiting forever.
        const isSharedWaiter = (SHARED_VIDEO_TYPES as string[]).includes(item.type);
        if (isSharedWaiter) {
          const { data: group } = await admin
            .from("content_items")
            .select("video_job_id, video_status, video_url")
            .eq("user_id", item.user_id)
            .filter("brand_id", brandOp(item.brand_id), item.brand_id ?? null)
            .eq("scheduled_date", item.scheduled_date)
            .in("type", SHARED_VIDEO_TYPES)
            .neq("id", item.id);
          const hasLive = (group ?? []).some(
            (g) =>
              Boolean(g.video_url) ||
              (g.video_status === "generating" && Boolean(g.video_job_id)),
          );
          if (!hasLive) {
            await admin
              .from("content_items")
              .update({ video_status: "none", video_error: null })
              .eq("id", item.id)
              .eq("video_status", "generating")
              .is("video_job_id", null);
          }
        }
        continue;
      }
      try {
        // Presenter reel, step 1: the HeyGen clip. When it is ready, compose it with the brand overlays (step 2, Shotstack).
        if (item.video_job_id.startsWith("hg_")) {
          const pres = await import("@/lib/presenter.server");
          const st = await pres.heygenStatus(item.video_job_id.slice(3));
          if (st.status === "failed" || (st.status === "completed" && !st.url)) {
            // Never leave the reel stuck: re-queue it as the standard explainer reel.
            const { data: m } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
            const meta = ((m as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
            await admin.from("content_items").update({ video_status: "none", video_job_id: null, video_error: `Presenter video failed (${st.error ?? "no file"}); using the standard reel.`, style_meta: { ...meta, presenter_failed: true } } as never).eq("id", item.id);
            continue;
          }
          if (st.status !== "completed") continue;
          const { data: m } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
          const meta = ((m as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
          const plan = meta["presenter"] as import("@/lib/presenter.server").PresenterPlan | undefined;
          const brand = (await loadBrand(admin, item.user_id, item.brand_id)) as Record<string, unknown> | null;
          if (!plan) throw new Error("The presenter plan was not saved.");
          let logoUrl: string | null = null;
          const logoPath = String(brand?.["logo_url"] ?? "");
          if (logoPath) {
            const { data: signed } = await admin.storage.from("content-media").createSignedUrl(logoPath, 60 * 60 * 6);
            logoUrl = signed?.signedUrl ?? null;
          }
          const renderId = await pres.submitPresenterCompose({
            heygenUrl: st.url!,
            seconds: st.duration ?? 12,
            plan,
            brandName: String(brand?.["business_name"] ?? ""),
            website: String(brand?.["website"] ?? ""),
            whatsapp: (brand?.["whatsapp_number"] as string | null | undefined) ?? null,
            logoUrl,
            logoTone: await (await import("@/lib/logo-tone.server")).logoTone(logoUrl),
            ...(await (async () => { const v = await (await import("@/lib/logo-tone.server")).logoVariants(admin, { userId: item.user_id, brandId: item.brand_id ?? null }, logoUrl); return { logoInk: v.ink, logoWhite: v.white, logoRatio: v.ratio }; })()),
            colors: (brand?.["brand_colors"] as Record<string, string> | null) ?? null,
          });
          await admin.from("content_items").update({ video_job_id: `ss_${renderId}` }).eq("id", item.id);
          continue;
        }
        const job = await getVideoJob(item.video_job_id);
        if (job.status === "failed") {
          await admin
            .from("content_items")
            .update({
              video_status: "failed",
              video_error: job.error?.message ?? "Video generation failed.",
            })
            .eq("id", item.id);
          failed += 1;
          continue;
        }
        if (job.status !== "completed") continue;

        const bytes = await downloadVideoBytes(item.video_job_id);
        const isShared = (SHARED_VIDEO_TYPES as string[]).includes(item.type);
        const path = isShared
          ? sharedVideoPath(item.user_id, item.scheduled_date, item.brand_id)
          : `${item.user_id}/${item.id}.mp4`;
        const { error: uploadError } = await admin.storage
          .from("content-media")
          .upload(path, bytes, { contentType: "video/mp4", upsert: true });
        if (uploadError) throw new Error(uploadError.message);

        const { error: updateError } = await admin
          .from("content_items")
          .update({ video_url: path, video_status: "completed", video_error: null })
          .eq("id", item.id);
        if (updateError) throw new Error(updateError.message);
        stored += 1;

        // Library: keep the finished video (raw file already in storage) for the brand's history.
        try {
          const { extractTags } = await import("@/lib/media-library.server");
          const { data: meta } = await admin.from("content_items").select("title, summary").eq("id", item.id).maybeSingle();
          await (admin as unknown as SupabaseClient).from("brand_media").upsert(
            {
              user_id: item.user_id,
              brand_id: item.brand_id ?? null,
              kind: "video",
              aspect: "9:16",
              storage_path: path,
              prompt: String(meta?.title ?? "").slice(0, 500),
              tags: extractTags(`${meta?.title ?? ""} ${meta?.summary ?? ""}`),
            },
            { onConflict: "storage_path" },
          );
        } catch (libraryError) {
          console.error("[media] could not save video to the library", libraryError);
        }

        // Propagate to every sibling in the group that was waiting on
        // this generation — no separate job, no separate cost for them.
        if (isShared) {
          const { error: propagateError } = await admin
            .from("content_items")
            .update({ video_url: path, video_status: "completed", video_error: null })
            .eq("user_id", item.user_id)
            .filter("brand_id", brandOp(item.brand_id), item.brand_id ?? null)
            .eq("scheduled_date", item.scheduled_date)
            .in("type", SHARED_VIDEO_TYPES)
            .neq("id", item.id)
            .eq("video_status", "generating")
            .is("video_url", null);
          if (propagateError) console.error(propagateError);
        }
      } catch (error) {
        console.error(error);
        const message = error instanceof Error ? error.message : "Video storage failed.";
        const { error: updateError } = await admin
          .from("content_items")
          .update({ video_status: "failed", video_error: message })
          .eq("id", item.id)
          .eq("video_status", "generating");
        if (updateError) console.error(updateError);
        failed += 1;
      }
    }

    // Reserve video capacity before doing the slower image batch. This ensures
    // newly generated videos begin rendering immediately instead of waiting for
    // every image request in this worker cycle to finish first.
    const activeCount = (active ?? []).length - stored - failed;
    const available = Math.max(0, ACTIVE_LIMIT - activeCount);

    if (available > 0) {
      let pendingQuery = admin
        .from("content_items")
        .select("id, user_id, brand_id, type, scheduled_date, title, summary, video_script, image_prompt")
        .in("type", VIDEO_TYPES)
        .eq("video_status", "none")
        .is("video_url", null)
        // Never start a paid video from a "Rendering…" placeholder: wait until the real
        // script and on-screen text have been written (status leaves "draft").
        .neq("status", "draft")
        // A slot whose text generation failed holds an error placeholder: never pay to render it.
        .neq("status", "failed")
        .eq("calendar_hidden", false)
        .order("scheduled_date", { ascending: true })
        .order("scheduled_time", { ascending: true })
        .limit(available);
      if (userId) pendingQuery = pendingQuery.eq("user_id", userId);
      const { data: pending, error: pendingError } = await pendingQuery;
      if (pendingError) throw new Error(pendingError.message);

      for (const item of pending ?? []) {
        try {
          const textOf = `${item.title ?? ""} ${item.summary ?? ""} ${item.video_script ?? ""}`;
          if (/generation failed|did not return content/i.test(textOf)) {
            await admin
              .from("content_items")
              .update({ video_status: "failed", video_error: "Skipped: the text for this slot failed to generate, so no paid render was started. Regenerate the slot's text first." })
              .eq("id", item.id)
              .eq("video_status", "none");
            failed += 1;
            continue;
          }
          // Shared-video group (Reel/Short/TikTok/Product video): don't submit a paid
          // job if a sibling on the same day already has one done or in
          // progress.
          if ((SHARED_VIDEO_TYPES as string[]).includes(item.type)) {
            const { data: siblings } = await admin
              .from("content_items")
              .select("video_status, video_url")
              .eq("user_id", item.user_id)
              .filter("brand_id", brandOp(item.brand_id), item.brand_id ?? null)
              .eq("scheduled_date", item.scheduled_date)
              .in("type", SHARED_VIDEO_TYPES)
              .neq("id", item.id);

            const completedSibling = (siblings ?? []).find(
              (s) => s.video_status === "completed" && s.video_url,
            );
            if (completedSibling?.video_url) {
              // Already finished — copy directly, no job, no cost.
              const { error: updateError } = await admin
                .from("content_items")
                .update({
                  video_url: completedSibling.video_url,
                  video_status: "completed",
                  video_error: null,
                })
                .eq("id", item.id)
                .eq("video_status", "none");
              if (updateError) throw new Error(updateError.message);
              started += 1;
              continue;
            }

            const inProgressSibling = (siblings ?? []).some((s) => s.video_status === "generating");
            if (inProgressSibling) {
              // A sibling's job is already running — mark this row as
              // waiting (generating, but with no video_job_id of its
              // own) rather than submit a second paid job. The
              // completion step above will find and complete every
              // waiting row in the group once the real job finishes.
              const { error: updateError } = await admin
                .from("content_items")
                .update({ video_status: "generating", updated_at: new Date().toISOString() } as never)
                .eq("id", item.id)
                .eq("video_status", "none");
              if (updateError) throw new Error(updateError.message);
              continue;
            }
            // No sibling has started yet — this row becomes the real
            // one and falls through to submit an actual job below.
          }

          // Claim the row BEFORE paying, so two overlapping runs can never both
          // submit a paid job for the same item.
          const { data: claimed, error: claimError } = await admin
            .from("content_items")
            .update({ video_status: "generating", video_error: null, updated_at: new Date().toISOString() } as never)
            .eq("id", item.id)
            .eq("video_status", "none")
            .select("id");
          if (claimError) throw new Error(claimError.message);
          if (!claimed || claimed.length === 0) continue;

          await (await import("@/lib/spend-guard.server")).setSpendContext(item.brand_id, item.user_id);
          const brand = await loadBrand(admin, item.user_id, item.brand_id);
          let job;
          // Presenter reel (HeyGen): used when switched on. Any problem falls through to the standard reel below.
          try {
            const pres = await import("@/lib/presenter.server");
            if (!pres.presenterEnabled() && pres.presenterTurn(`${item.brand_id ?? ""}:${item.scheduled_date ?? item.id}`)) {
              // This reel's turn for a presenter, but it is switched off here: say so on the item instead of failing silently.
              const missing = [
                (process.env["PRESENTER_REELS"] ?? "").trim().toLowerCase() === "on" ? "" : "PRESENTER_REELS=on",
                process.env["HEYGEN_API_KEY"]?.trim() ? "" : "HEYGEN_API_KEY",
                process.env["HEYGEN_AVATAR_ID"]?.trim() ? "" : "HEYGEN_AVATAR_ID",
              ].filter(Boolean).join(", ");
              const { data: sm } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
              const cur = ((sm as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
              await admin.from("content_items").update({ style_meta: { ...cur, presenter_skipped: `missing in this environment: ${missing}` } } as never).eq("id", item.id);
            }
            if (pres.presenterEnabled() && pres.presenterTurn(`${item.brand_id ?? ""}:${item.scheduled_date ?? item.id}`)) {
              const { data: m } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
              const meta = ((m as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
              if (!meta["presenter_failed"]) {
                const { pickVideoLanguage } = await import("@/lib/languages");
                const language = pickVideoLanguage(String((brand as Record<string, unknown> | null)?.["languages"] ?? ""), item.scheduled_date ?? item.id, (item as { type?: string }).type);
                const plan = await pres.writePresenterPlan(brand, { title: item.title, summary: item.summary, video_script: item.video_script }, language);
                const hgId = await pres.submitPresenter(plan, (brand as Record<string, unknown> | null)?.["brand_colors"] as { secondary?: string; primary?: string } | null);
                await admin.from("content_items").update({ style_meta: { ...meta, presenter: plan, voice_language: language } } as never).eq("id", item.id);
                job = { id: `hg_${hgId}`, status: "queued" as const };
              }
            }
          } catch (presenterError) {
            console.error("[presenter] falling back to the standard reel:", presenterError instanceof Error ? presenterError.message : presenterError);
            // Leave a visible reason on the item (Admin can read style_meta.presenter_error) instead of failing silently.
            try {
              const { data: pm } = await admin.from("content_items").select("style_meta" as never).eq("id", item.id).maybeSingle();
              const cur = ((pm as unknown as { style_meta?: Record<string, unknown> | null } | null)?.style_meta ?? {}) as Record<string, unknown>;
              await admin.from("content_items").update({ style_meta: { ...cur, presenter_error: (presenterError instanceof Error ? presenterError.message : String(presenterError)).slice(0, 240) } } as never).eq("id", item.id);
            } catch { /* note only */ }
          }
          try {
          if (!job) job = await createVideoJob(
            videoPromptFor(
              {
                type: item.type,
                title: item.title,
                summary: item.summary ?? "",
                video_script: item.video_script ?? "",
                image_prompt: item.image_prompt ?? "",
              },
              brand as never,
            ),
            {
              // ONE video per brand per day, always vertical 9:16; every video
              // channel reuses this same file.
              aspectRatio: "9:16",
              // Locked at 10s flat for every type during testing, to
              // keep per-generation cost predictable — raise once
              // volume/cost is confirmed acceptable.
              durationSeconds: envInt("VIDEO_SECONDS", 6, 10),
              explainer: (await import("@/lib/explainer.server")).explainerEnabled()
                ? await explainerInputFor(admin, item, brand as never, { userId: item.user_id, brandId: item.brand_id ?? null })
                : undefined,
            },
          );
          } catch (submitError) {
            // Never auto-retry a paid call: mark failed and stop.
            const msg = submitError instanceof Error ? submitError.message : "Video request failed.";
            // A daily-limit refusal cost nothing and is not a real failure: keep the card queued (it retries after the limit resets).
            const limitHit = /^Daily /.test(msg);
            await admin.from("content_items").update({ video_status: limitHit ? "none" : "failed", video_error: msg.slice(0, 500) }).eq("id", item.id);
            failed += 1;
            continue;
          }
          const { error: updateError } = await admin
            .from("content_items")
            .update({ video_job_id: job.id, video_status: "generating", video_error: null })
            .eq("id", item.id);
          if (updateError) throw new Error(updateError.message);
          started += 1;
        } catch (error) {
          console.error(error);
          // Show the reason on the card instead of a silent "paused". The row stays
          // "none", so the next run retries (a rejected request costs nothing).
          const reason = error instanceof Error ? error.message : "Video request failed.";
          failed += 1;
          const { error: noteError } = await admin
            .from("content_items")
            .update({ video_error: reason.slice(0, 500) })
            .eq("id", item.id)
            .eq("video_status", "none");
          if (noteError) console.error(noteError);
        }
      }
    }
  }

  // Render missing single-image posts and video thumbnails even while videos
  // are paused. Opening a calendar item must never trigger this work — this
  // makes asset creation continue after the user closes the calendar.
  let pendingImagesQuery = admin
    .from("content_items")
    .select("id, user_id, brand_id, type, scheduled_date, title, summary, image_prompt, style_meta" as never)
    .in("type", SINGLE_IMAGE_TYPES)
    .is("image_url", null)
    // a slot still being written, or one whose text failed, has nothing to illustrate
    .neq("status", "draft")
    .neq("status", "failed")
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true })
    .limit(IMAGE_BATCH_LIMIT * 8);
  if (userId) pendingImagesQuery = pendingImagesQuery.eq("user_id", userId);
  const { data: pendingImages, error: pendingImagesError } = await pendingImagesQuery;
  if (pendingImagesError) throw new Error(pendingImagesError.message);

  const imageResults: PromiseSettledResult<string>[] = [];
  // One failing post must never block the rest of the queue: it is retried, then drawn without a
  // photo (type-only design), and after 5 failed tries it is skipped and shown in Admin > Brain.
  type ImgItem = { id: string; user_id: string; brand_id: string | null; type: string; scheduled_date: string; title: string | null; summary: string | null; image_prompt: string | null; style_meta?: { image_tries?: number; photo_src?: string } | null };
  const triesOf = (it: ImgItem) => Number(it.style_meta?.image_tries ?? 0) || 0;
  const imageQueue = ((pendingImages ?? []) as unknown as ImgItem[]).filter((it) => triesOf(it) < 5).slice(0, IMAGE_BATCH_LIMIT);
  for (const item of imageQueue) {
    const forcePlain = triesOf(item) >= 3;
    try {
      // Shared-image group (LinkedIn/Instagram/Facebook/Twitter): check
      // whether a sibling type on the same day already rendered the
      // shared image before paying for a fresh generation.
      if ((SHARED_IMAGE_TYPES as string[]).includes(item.type)) {
        // Each card gets its own picture. Two cards share one only when their poster copy is identical.
        const path = `${item.user_id}/${item.scheduled_date}${item.brand_id ? `-${item.brand_id}` : ""}-${item.id}-social-${Date.now().toString(36)}.png`;
        const { data: sibling } = item.image_prompt
          ? await admin
              .from("content_items")
              .select("id, image_url")
              .eq("user_id", item.user_id)
              .filter("brand_id", brandOp(item.brand_id), item.brand_id ?? null)
              .eq("scheduled_date", item.scheduled_date)
              .in("type", SHARED_IMAGE_TYPES)
              .eq("image_prompt", item.image_prompt)
              .not("image_url", "is", null)
              .neq("id", item.id)
              .limit(1)
              .maybeSingle()
          : { data: null };

        if (sibling?.image_url) {
          // Already rendered by a sibling — just point this row at the
          // same file. No generation call, no cost.
          const { error: updateError } = await admin
            .from("content_items")
            .update({ image_url: sibling.image_url })
            .eq("id", item.id)
            .is("image_url", null);
          if (updateError) throw new Error(updateError.message);
          imageResults.push({ status: "fulfilled", value: item.id });
          continue;
        }

        // First of the group to render today — generate once, upload to
        // the SHARED path (not a per-item path) so siblings can find it.
        const brand = await loadBrand(admin, item.user_id, item.brand_id);
        const photo = forcePlain
          ? null
          : (await templateNeedsNoPhoto(admin, item.id))
            ? (await savedPhoto(admin, item as never)) ?? (await libraryOnlyPhoto(admin, item as never, aspectForType(item.type)))
            : (await savedPhoto(admin, item as never)) ?? (await assetPhoto(admin, item)) ?? await photoFor(
              admin,
              item as never,
              imagePromptFor(item as never, brand as never),
              aspectForType(item.type),
            );
        const bytes = await designPoster(admin, photo, item, brand as never, aspectForType(item.type));
        const { error: uploadError } = await admin.storage
          .from("content-media")
          .upload(path, bytes, { contentType: "image/png", upsert: true });
        if (uploadError) throw new Error(uploadError.message);
        const { error: updateError } = await admin
          .from("content_items")
          .update({ image_url: path })
          .eq("id", item.id)
          .is("image_url", null);
        if (updateError) throw new Error(updateError.message);
        imageResults.push({ status: "fulfilled", value: item.id });
        continue;
      }

      // Video cover frame: all video types of one brand and day share ONE video, so
      // they share ONE cover image too (instead of paying for four).
      if ((SHARED_VIDEO_TYPES as string[]).includes(item.type)) {
        const thumbPath = `${item.user_id}/${item.scheduled_date}${
          item.brand_id ? `-${item.brand_id}` : ""
        }-shared-video-cover.png`;
        const { data: coverSibling } = await admin
          .from("content_items")
          .select("id")
          .eq("user_id", item.user_id)
          .filter("brand_id", brandOp(item.brand_id), item.brand_id ?? null)
          .eq("scheduled_date", item.scheduled_date)
          .in("type", SHARED_VIDEO_TYPES)
          .eq("image_url", thumbPath)
          .limit(1)
          .maybeSingle();
        if (!coverSibling) {
          const coverBrand = await loadBrand(admin, item.user_id, item.brand_id);
          const coverPhoto = forcePlain ? null : (await savedPhoto(admin, item as never)) ?? (await assetPhoto(admin, item)) ?? await photoFor(
            admin,
            item as never,
            imagePromptFor(item as never, coverBrand as never),
            aspectForType(item.type),
          );
          const coverBytes = await designPoster(
            admin, coverPhoto, item, coverBrand as never, aspectForType(item.type),
          );
          const { error: coverUploadError } = await admin.storage
            .from("content-media")
            .upload(thumbPath, coverBytes, { contentType: "image/png", upsert: true });
          if (coverUploadError) throw new Error(coverUploadError.message);
        }
        const { error: coverUpdateError } = await admin
          .from("content_items")
          .update({ image_url: thumbPath })
          .eq("id", item.id)
          .is("image_url", null);
        if (coverUpdateError) throw new Error(coverUpdateError.message);
        imageResults.push({ status: "fulfilled", value: item.id });
        continue;
      }

      // Not in the shared group (pinterest, video thumbnails) — generate
      // its own unique image as before.
      const brand = await loadBrand(admin, item.user_id, item.brand_id);
      const photo = forcePlain
        ? null
        : (await templateNeedsNoPhoto(admin, item.id))
          ? (await savedPhoto(admin, item as never)) ?? (await libraryOnlyPhoto(admin, item as never, aspectForType(item.type)))
          : (await savedPhoto(admin, item as never)) ?? (await assetPhoto(admin, item)) ?? await photoFor(
            admin,
            item as never,
            imagePromptFor(item as never, brand as never),
            aspectForType(item.type),
          );
      const bytes = await designPoster(admin, photo, item, brand as never, aspectForType(item.type));
      const path = `${item.user_id}/${item.id}.png`;
      const { error: uploadError } = await admin.storage
        .from("content-media")
        .upload(path, bytes, { contentType: "image/png", upsert: true });
      if (uploadError) throw new Error(uploadError.message);
      const { error: updateError } = await admin
        .from("content_items")
        .update({ image_url: path })
        .eq("id", item.id)
        .is("image_url", null);
      if (updateError) throw new Error(updateError.message);
      imageResults.push({ status: "fulfilled", value: item.id });
    } catch (error) {
      await noteImageFailure(admin, item.id, error);
      imageResults.push({ status: "rejected", reason: error });
    }
  }
  imageResults.forEach((result) => {
    if (result.status === "rejected") console.error(result.reason);
  });
  let imagesStored = imageResults.filter((result) => result.status === "fulfilled").length;

  // Blog posts get one of the brand's own photos (hero product first, then Brand Assets) as their
  // header image. No generation and no cost: a blog with no uploaded photo simply stays without one.
  try {
    let blogQuery = admin
      .from("content_items")
      .select("id, user_id, brand_id, scheduled_date")
      .eq("type", "blog")
      .is("image_url", null)
      .neq("status", "draft")
      .neq("status", "failed")
      .limit(8);
    if (userId) blogQuery = blogQuery.eq("user_id", userId);
    const { data: blogs } = await blogQuery;
    if (blogs?.length) {
      const { brandPhotoBytes } = await import("@/lib/stock-media.server");
      for (const blog of blogs) {
        const bytes = await brandPhotoBytes(admin as never, { userId: blog.user_id, brandId: blog.brand_id, seed: blog.id, used: new Set() });
        if (!bytes) continue;
        const png = bytes[0] === 0x89 && bytes[1] === 0x50;
        const webp = bytes[8] === 0x57 && bytes[9] === 0x45;
        const ext = png ? "png" : webp ? "webp" : "jpg";
        const path = `${blog.user_id}/${blog.id}-blog.${ext}`;
        const { error: upErr } = await admin.storage
          .from("content-media")
          .upload(path, bytes, { contentType: png ? "image/png" : webp ? "image/webp" : "image/jpeg", upsert: true });
        if (upErr) continue;
        const { error: updErr } = await admin.from("content_items").update({ image_url: path }).eq("id", blog.id).is("image_url", null);
        if (!updErr) imagesStored += 1;
      }
    }
  } catch (error) {
    console.error("[blog] header image failed", error);
  }

  // Carousels don't fit the single image_url path above — each one needs
  // multiple slide images. Same "keep working after the calendar closes"
  // principle: pick up carousels with any un-rendered slide and fill them
  // in — but only ONE slide per call (see IMAGE_BATCH_LIMIT comment above
  // for why), saving immediately after that slide so a later slide failing
  // on a future call can never discard already-completed ones.
  let pendingCarouselsQuery = admin
    .from("content_items")
    .select("id, user_id, brand_id, carousel_slides, carousel_image_urls")
    .eq("type", "carousel")
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true })
    .limit(CAROUSEL_BATCH_LIMIT * 8); // over-fetch; most will already be complete
  if (userId) pendingCarouselsQuery = pendingCarouselsQuery.eq("user_id", userId);
  const { data: pendingCarouselsRaw, error: pendingCarouselsError } = await pendingCarouselsQuery;
  if (pendingCarouselsError) throw new Error(pendingCarouselsError.message);

  const pendingCarousels = (pendingCarouselsRaw ?? [])
    .filter((item) => {
      const slides = (item.carousel_slides as unknown[] | null) ?? [];
      const images = (item.carousel_image_urls as string[] | null) ?? [];
      return slides.length > 0 && images.filter(Boolean).length < slides.length;
    })
    .slice(0, CAROUSEL_BATCH_LIMIT);

  const carouselResults: PromiseSettledResult<string>[] = [];
  for (const item of pendingCarousels) {
    try {
      const brand = await loadBrand(admin, item.user_id, item.brand_id);

      const slides = (item.carousel_slides as Array<{
        headline?: string;
        subtext?: string;
        image_prompt?: string;
      }>) ?? [];
      const urls = [...((item.carousel_image_urls as string[] | null) ?? [])];

      const missing = slides
        .map((_, i) => i)
        .filter((i) => !urls[i])
        .slice(0, CAROUSEL_SLIDES_PER_CALL);
      if (missing.length === 0) continue; // shouldn't happen given the filter above, but be safe

      // Make the next few slides at the same time; save every one that succeeds.
      const made = await Promise.allSettled(
        missing.map(async (index) => {
          const bytes = await renderCarouselSlideBytes(admin, item, brand as never, slides, index);
          const path = `${item.user_id}/${item.id}-slide-${index}-${Date.now().toString(36)}.png`;
          const { error: uploadError } = await admin.storage
            .from("content-media")
            .upload(path, bytes, { contentType: "image/png", upsert: true });
          if (uploadError) throw new Error(uploadError.message);
          return { index, path };
        }),
      );
      let savedAny = false;
      for (const r of made) {
        if (r.status === "fulfilled") {
          urls[r.value.index] = r.value.path;
          savedAny = true;
        }
      }
      if (!savedAny) {
        const firstFail = made.find((r) => r.status === "rejected") as PromiseRejectedResult;
        throw firstFail.reason instanceof Error ? firstFail.reason : new Error("Slide failed");
      }

      const { error: updateError } = await admin
        .from("content_items")
        .update({ carousel_image_urls: urls } as never)
        .eq("id", item.id);
      if (updateError) throw new Error(updateError.message);
      carouselResults.push({ status: "fulfilled", value: item.id });
    } catch (error) {
      carouselResults.push({ status: "rejected", reason: error });
    }
  }
  carouselResults.forEach((result) => {
    if (result.status === "rejected") console.error(result.reason);
  });
  const carouselsStored = carouselResults.filter((result) => result.status === "fulfilled").length;

  const { sceneNotes } = await import("@/lib/product-scenes.server");
  return {
    started,
    stored,
    failed,
    imagesStored,
    carouselsStored,
    paused: !videoGenerationEnabled,
    sceneNotes: [...sceneNotes],
  };
}
