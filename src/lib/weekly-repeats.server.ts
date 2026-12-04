/**
 * Repeat posts for the weekly posting allocation (see weekly-posting.ts). Server-only.
 *
 * A generation makes one card per type. Types listed on several days are posted again: when the
 * generation finishes, createRepeats adds a repeat row for each later day. A repeat is a normal
 * content_items row (so it shows in the calendar and is posted by the normal publisher) that
 * mirrors its original card. It stays switched off until the original's media is ready, and
 * syncRepeats keeps copying the original's text and media into it, so an edit to the original
 * also reaches the repeats that have not been posted yet.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { REPEAT_PLACEHOLDER_TITLE, addDays, repeatSlots } from "@/lib/weekly-posting";
import { isImageType, isVideoType } from "@/lib/content.server";

type Admin = SupabaseClient<any, any, any>;

interface Item {
  id: string;
  user_id: string;
  brand_id: string | null;
  type: string;
  status: string;
  enabled: boolean;
  autopost: boolean;
  platforms: string[] | null;
  scheduled_date: string;
  scheduled_time: string | null;
  title: string;
  repeat_of: string | null;
  style_meta: Record<string, unknown> | null;
  image_url: string | null;
  video_url: string | null;
  carousel_slides: unknown[] | null;
  carousel_image_urls: string[] | null;
  reviewed_at: string | null;
  [key: string]: unknown;
}

/** True once the media a post of this type needs exists (a blog needs none). */
export function mediaReadyFor(row: Pick<Item, "type" | "image_url" | "video_url" | "carousel_slides" | "carousel_image_urls">): boolean {
  if (isVideoType(row.type)) return Boolean(row.video_url);
  if (isImageType(row.type)) return Boolean(row.image_url);
  if (row.type === "carousel") {
    const slides = row.carousel_slides?.length ?? 0;
    const images = (row.carousel_image_urls ?? []).filter(Boolean).length;
    return slides > 0 && images >= slides;
  }
  return true;
}

/** What a repeat copies from its original. Dates, times, status and publishing fields stay its own. */
const MIRRORED = [
  "title", "summary", "body", "caption", "hashtags", "image_prompt", "image_url", "video_script",
  "video_url", "voiceover_url", "video_status", "carousel_slides", "carousel_image_urls", "platforms",
  "autopost",
] as const;

export interface FinishedJob {
  id: string;
  user_id: string;
  brand_id?: string | null;
  week_start?: string | null;
}

/** Called once when a weekly generation job completes. Safe to call twice: existing repeats are kept. */
export async function createRepeats(admin: Admin, job: FinishedJob): Promise<number> {
  if (!job.week_start || !job.brand_id) return 0;
  const weekEnd = addDays(job.week_start, 6);
  const { data } = await admin
    .from("content_items")
    .select("*")
    .eq("brand_id", job.brand_id)
    .eq("user_id", job.user_id)
    .gte("scheduled_date", job.week_start)
    .lte("scheduled_date", weekEnd)
    .eq("calendar_hidden", false)
    .is("repeat_of", null)
    .in("status", ["scheduled", "posted"])
    .order("scheduled_date", { ascending: true });
  const originals = (data ?? []) as Item[];
  const byType = new Map<string, Item>();
  for (const o of originals) if (!byType.has(o.type)) byType.set(o.type, o);
  if (!byType.size) return 0;

  const { data: have } = await admin
    .from("content_items")
    .select("repeat_of, scheduled_date")
    .in("repeat_of", [...byType.values()].map((o) => o.id));
  const exists = new Set((have ?? []).map((r: { repeat_of: string; scheduled_date: string }) => `${r.repeat_of}:${r.scheduled_date}`));

  const rows: Record<string, unknown>[] = [];
  const originalDate = Object.fromEntries([...byType].map(([t, o]) => [t, o.scheduled_date]));
  for (const { type, date } of repeatSlots(job.week_start, originalDate)) {
    const original = byType.get(type)!;
    if (exists.has(`${original.id}:${date}`)) continue;
    rows.push({
      user_id: job.user_id,
      brand_id: job.brand_id,
      type,
      scheduled_date: date,
      scheduled_time: original.scheduled_time ?? "10:00:00",
      status: "scheduled",
      enabled: false, // switched on by syncRepeats once the original's media is ready
      autopost: original.autopost,
      platforms: original.platforms ?? [],
      title: REPEAT_PLACEHOLDER_TITLE,
      repeat_of: original.id,
      style_meta: { ...(original.style_meta ?? {}), repeat: true },
      video_status: "repeat", // never matches the paid render queue (it only picks "none")
    });
  }
  if (!rows.length) return 0;
  const { error } = await admin.from("content_items").insert(rows as never);
  if (error) throw new Error(error.message);
  // Fill the new repeats in straight away, so they never sit on a "waiting" placeholder.
  try {
    await syncRepeats(admin, job.user_id);
  } catch (e) {
    console.error("[repeats] first sync failed", e);
  }
  return rows.length;
}

/** Copies each original's current text and media into its unposted repeats. Cheap when nothing changed. */
export async function syncRepeats(admin: Admin, userId?: string): Promise<{ updated: number }> {
  let query = admin
    .from("content_items")
    .select("*")
    .not("repeat_of", "is", null)
    .eq("status", "scheduled")
    .eq("calendar_hidden", false) // archived repeats are left as they are
    .limit(300);
  if (userId) query = query.eq("user_id", userId);
  const { data } = await query;
  const repeats = (data ?? []) as Item[];
  if (!repeats.length) return { updated: 0 };

  const ids = [...new Set(repeats.map((r) => r.repeat_of!))];
  const { data: origData } = await admin.from("content_items").select("*").in("id", ids);
  const originals = new Map(((origData ?? []) as Item[]).map((o) => [o.id, o]));

  let updated = 0;
  for (const r of repeats) {
    const o = originals.get(r.repeat_of!);
    if (!o || !["scheduled", "posted"].includes(o.status) || !mediaReadyFor(o)) continue;
    const patch: Record<string, unknown> = {};
    for (const k of MIRRORED) {
      if (JSON.stringify(r[k] ?? null) !== JSON.stringify(o[k] ?? null)) patch[k] = o[k] ?? null;
    }
    if (r.title === REPEAT_PLACEHOLDER_TITLE) patch["enabled"] = o.enabled;
    // Reviewing the original reviews its repeats. One way only: a repeat reviewed on its own stays reviewed.
    if (o.reviewed_at && !r.reviewed_at) patch["reviewed_at"] = o.reviewed_at;
    if (!Object.keys(patch).length) continue;
    const { error } = await admin.from("content_items").update(patch as never).eq("id", r.id).eq("status", "scheduled");
    if (error) console.error("[repeats] sync failed", r.id, error.message);
    else updated += 1;
  }
  return { updated };
}
