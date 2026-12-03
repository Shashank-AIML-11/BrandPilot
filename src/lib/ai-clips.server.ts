/**
 * AI footage (Veo through fal), made rarely and kept for good.
 *
 * Order for a video scene: the brand's stored clips first (stock or AI), then free stock, and only when
 * neither fits does this make ONE new AI clip, saved raw in the brand's library so later weeks reuse it.
 * Never more than VEO_CLIPS_PER_WEEK (default 1) new clips per brand in 7 days, and nothing at all unless
 * FAL_VIDEO_ENABLED=true. The raw clip is vertical 9:16; Shotstack crops it to other sizes at render.
 *
 * Env: FAL_VIDEO_ENABLED=true, FAL_VIDEO_MODEL=fal-ai/veo3.1/lite, VEO_CLIPS_PER_WEEK (default 1),
 *      FAL_DAILY_VIDEO_CAP (default 4), VEO_SECONDS (4, 6 or 8; default 8).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractTags } from "@/lib/media-library.server";

export const aiClipsEnabled = () =>
  (process.env["FAL_VIDEO_ENABLED"] ?? "").trim().toLowerCase() === "true" && /veo|kling/i.test(process.env["FAL_VIDEO_MODEL"] ?? "");

interface Ctx {
  userId: string;
  brandId: string | null;
  idea: string;
  brand?: { business_name?: string | null; products_services?: string | null; description?: string | null; industry?: string | null } | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signed(admin: SupabaseClient, path: string) {
  return (await admin.storage.from("content-media").createSignedUrl(path, 60 * 60 * 6)).data?.signedUrl ?? null;
}

async function isRootUser(a: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data } = await a.from("user_roles").select("role").eq("user_id", userId).eq("role", "root").limit(1);
    return (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

/** A clip the brand already owns that fits this scene (AI or stock). Reuse ignores the usual cooldown: these are expensive to make. */
export async function storedAiClip(admin: unknown, ctx: Ctx, exclude?: Set<string>): Promise<{ url: string; path: string } | null> {
  if (!ctx.brandId) return null;
  try {
    const a = admin as SupabaseClient;
    const want = extractTags(ctx.idea);
    if (want.length < 2) return null;
    const { data } = await a.from("brand_media").select("id, storage_path, tags, used_count").eq("brand_id", ctx.brandId).eq("kind", "broll").eq("source", "veo").limit(100);
    let best: { row: { id: string; storage_path: string; used_count: number }; score: number } | null = null;
    for (const r of (data ?? []) as Array<{ id: string; storage_path: string; tags: string[] | null; used_count: number }>) {
      if (exclude?.has(r.storage_path)) continue;
      const shared = (r.tags ?? []).filter((t) => want.includes(t)).length;
      if (shared < 2 || shared / Math.max(1, Math.min(want.length, (r.tags ?? []).length)) < 0.5) continue;
      const score = shared - r.used_count * 0.01;
      if (!best || score > best.score) best = { row: r, score };
    }
    if (!best) return null;
    const url = await signed(a, best.row.storage_path);
    if (!url) return null;
    await a.from("brand_media").update({ used_count: best.row.used_count + 1, last_used_at: new Date().toISOString() }).eq("id", best.row.id);
    exclude?.add(best.row.storage_path);
    console.log(`[ai-clip] reused ${best.row.storage_path}`);
    return { url, path: best.row.storage_path };
  } catch (error) {
    console.error("[ai-clip] library lookup failed", error);
    return null;
  }
}

/** Makes one new AI clip for this scene (if the weekly allowance is unused), saves the raw file and returns it. Null on any problem. */
export async function makeAiClip(admin: unknown, ctx: Ctx, exclude?: Set<string>): Promise<{ url: string; path: string } | null> {
  if (!aiClipsEnabled() || !ctx.brandId) return null;
  try {
    const a = admin as SupabaseClient;
    // Root accounts have no weekly limit (the daily fal video cap still applies). Everyone else: VEO_CLIPS_PER_WEEK.
    const root = (process.env["VEO_UNLIMITED_ROOT"] ?? "on").trim().toLowerCase() !== "off" && (await isRootUser(a, ctx.userId));
    const uncapped = (await import("@/lib/spend-guard.server")).capsDisabled();
    if (!root && !uncapped) {
      const perWeek = Math.max(0, Number(process.env["VEO_CLIPS_PER_WEEK"] ?? 1) || 0);
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const { count } = await a.from("brand_media").select("id", { count: "exact", head: true }).eq("brand_id", ctx.brandId).eq("source", "veo").gte("created_at", since);
      if ((count ?? 0) >= perWeek) return null;
    }

    const { createVideoJob, getVideoJob, downloadVideoBytes } = await import("@/lib/ai.server");
    const b = ctx.brand ?? {};
    const prompt = [
      `Cinematic vertical footage for a short social video: ${ctx.idea.slice(0, 220)}.`,
      b.business_name ? `For the brand ${b.business_name}${b.industry ? ` (${b.industry})` : ""}.` : "",
      b.products_services ? `Their world: ${String(b.products_services).slice(0, 160)}.` : "",
      "Natural light, smooth slow camera movement, realistic people and places, one clear subject. No text, no captions, no logos, no watermark.",
    ].filter(Boolean).join(" ");
    const seconds = Math.min(8, Math.max(4, Number(process.env["VEO_SECONDS"] ?? 8) || 8));
    const job = await createVideoJob(prompt, { aspectRatio: "9:16", durationSeconds: seconds, clip: true });
    let done = false;
    for (let i = 0; i < 40 && !done; i += 1) {
      await sleep(3000);
      const st = await getVideoJob(job.id);
      if (st.status === "failed") throw new Error(st.error?.message || "AI clip failed");
      done = st.status === "completed";
    }
    if (!done) {
      console.error(`[ai-clip] job ${job.id} not ready in time; scene falls back`);
      return null;
    }
    const bytes = await downloadVideoBytes(job.id);
    const path = `library/${ctx.userId}/${ctx.brandId}/veo-${crypto.randomUUID()}.mp4`;
    const up = await a.storage.from("content-media").upload(path, bytes, { contentType: "video/mp4", upsert: true });
    if (up.error) return null;
    await a.from("brand_media").insert({
      user_id: ctx.userId, brand_id: ctx.brandId, kind: "broll", aspect: "9:16", storage_path: path,
      prompt: ctx.idea.slice(0, 500), tags: extractTags(ctx.idea), source: "veo", duration_s: seconds,
    });
    exclude?.add(path);
    const url = await signed(a, path);
    return url ? { url, path } : null;
  } catch (error) {
    console.error("[ai-clip] could not make a clip", error);
    return null;
  }
}
