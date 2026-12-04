/** Auto-posts scheduled content whose time has arrived. Server-only. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { publishItemToChannels } from "./publish.server";
import { isVideoType, isImageType } from "@/lib/content.server";
import { isCampaignDue } from "@/lib/campaign";

type Admin = SupabaseClient<never, never, never>;

const BATCH = 5;

/**
 * Posting times are India time. Dates and times are compared in IST so an item is never
 * posted hours early or late.
 *
 * Each account has one posting slot (profiles.autopost_slot, e.g. "08:00"). A card goes out
 * once, in the window that opens at its owner's slot. The publish job runs every 30 minutes,
 * so the window leaves room for a delayed run or a retry; a card that misses its window
 * simply waits for the next day's slot instead of posting at an unexpected hour.
 */
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

export function istNow(now: Date): { today: string; time: string } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS).toISOString();
  return { today: ist.slice(0, 10), time: ist.slice(11, 19) };
}

const DEFAULT_SLOT = "08:00";
/** How long after its slot an account's cards can still go out (covers delays and retries). */
const SLOT_WINDOW_MINUTES = 120;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m ?? 0);
}

/** True when `now` (HH:MM:SS, IST) is inside the window that opens at `slot` (HH:MM). */
export function isInSlotWindow(slot: string, now: string): boolean {
  const start = minutesOf(slot);
  const current = minutesOf(now);
  return current >= start && current < start + SLOT_WINDOW_MINUTES;
}

export interface PublishQueueOptions {
  /**
   * Publish everything due whatever the account's slot is. Only for manual or test runs;
   * leave false (the default) so each account posts at its own slot.
   */
  ignoreTime?: boolean;
  batch?: number;
  /** Items already tried in this run, so a failing item is not retried straight away. */
  skipIds?: Set<string>;
}

export async function processPublishQueue(admin: Admin, opts: PublishQueueOptions = {}) {
  const batchSize = opts.batch ?? BATCH;
  const { today, time } = istNow(new Date());

  // Weekly repeats mirror their original card (text and media); keep them current before posting.
  try {
    const { syncRepeats } = await import("@/lib/weekly-repeats.server");
    await syncRepeats(admin as never);
  } catch (error) {
    console.error("[publish-queue] repeat sync failed", error);
  }

  // Admin Portal switch (Automation tab): when OFF, nothing is posted automatically.
  // Manual "Post now" is not affected. Read live, so it applies on the next run.
  const { getAutomationSetting } = await import("@/lib/app-settings.server");
  if (!(await getAutomationSetting(admin, "autopost_enabled"))) {
    return { publishChecked: 0, publishPosted: 0, publishFailed: 0, skipped: "autopost is switched off in the Admin Portal" };
  }

  const query = admin
    .from("content_items")
    .select(
      "id, user_id, type, platforms, scheduled_date, scheduled_time, reviewed_at, image_url, video_url, carousel_slides, carousel_image_urls, style_meta",
    )
    .eq("status", "scheduled")
    .eq("enabled", true)
    .eq("autopost", true)
    .eq("calendar_hidden", false) // cards cleared from the calendar (Refresh, regenerate, reject) never auto-post
    .lte("scheduled_date", today)
    .lt("publish_attempts", 3);
  // Whether a card is due depends on its owner's slot, which is checked below. A wider
  // fetch keeps cards that are not due yet from crowding out the ones that are.
  const { data } = await query
    .order("scheduled_date", { ascending: true })
    .order("scheduled_time", { ascending: true })
    .limit(opts.ignoreTime ? batchSize * 4 : 400);

  const rows = (data ?? []) as unknown as Array<{
    id: string;
    user_id: string;
    type: string;
    platforms: string[] | null;
    scheduled_date: string;
    scheduled_time: string | null;
    reviewed_at: string | null;
    image_url: string | null;
    video_url: string | null;
    carousel_slides: unknown[] | null;
    carousel_image_urls: string[] | null;
    style_meta: Record<string, unknown> | null;
  }>;

  function mediaReady(row: (typeof rows)[number]): boolean {
    if (isVideoType(row.type)) return Boolean(row.video_url);
    if (isImageType(row.type)) return Boolean(row.image_url);
    if (row.type === "carousel") {
      const slideCount = row.carousel_slides?.length ?? 0;
      const imageCount = (row.carousel_image_urls ?? []).filter(Boolean).length;
      return slideCount > 0 && imageCount >= slideCount;
    }
    return true; // blog — no media required
  }

  // Account-wide Autopost switch (sidebar toggle), OFF unless the user turned it ON.
  //  - Autopost ON : every due card is posted at the account's slot (no review step).
  //  - Autopost OFF: nothing is posted automatically. The user picks cards and presses Post now.
  // Only cards dated today or earlier are picked up, never tomorrow's.
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const autopostUsers = new Set<string>();
  const slotByUser = new Map<string, string>();
  const allowedUsers = new Set<string>(userIds);
  if (userIds.length > 0) {
    const { data: profiles } = await (
      admin as unknown as {
        from: (t: string) => {
          select: (c: string) => {
            in: (
              c: string,
              v: string[],
            ) => Promise<{
              data: Array<{ id: string; autopost_enabled: boolean | null; autopost_slot: string | null }> | null;
            }>;
          };
        };
      }
    )
      .from("profiles")
      .select("id, autopost_enabled, autopost_slot")
      .in("id", userIds);
    for (const row of profiles ?? []) {
      if (row.autopost_enabled === true) autopostUsers.add(row.id);
      slotByUser.set(row.id, row.autopost_slot || DEFAULT_SLOT);
    }

    // Plans are prepaid 30-day periods. Once a plan has lapsed, its scheduled
    // posts are left untouched (not marked as failed) and go out only after
    // the plan is renewed.
    const { usersWithAccess } = await import("@/lib/generation-entitlements");
    const paid = await usersWithAccess(admin as never, [...allowedUsers]);
    for (const id of [...allowedUsers]) if (!paid.has(id)) allowedUsers.delete(id);
  }

  // Campaign cards (owner only) carry their own date and time and ignore the account slot.
  const isCampaignRow = (row: (typeof rows)[number]) => row.style_meta?.["campaign"] === true;
  // Cards the user scheduled from the calendar ("Post now" > pick a time) carry their own posting moment.
  const manualAt = (row: (typeof rows)[number]): number | null => {
    const v = row.style_meta?.["manual_post_at"];
    const t = typeof v === "string" ? Date.parse(v) : NaN;
    return Number.isFinite(t) ? t : null;
  };
  const now = { today, time };

  const due = rows
    .filter((row) => allowedUsers.has(row.user_id))
    .filter((row) => isCampaignRow(row) || manualAt(row) !== null || autopostUsers.has(row.user_id))
    .filter((row) => !opts.skipIds?.has(row.id))
    // Post only inside the window that opens at the owner's slot (campaign cards: at their own time).
    .filter((row) =>
      manualAt(row) !== null
        ? opts.ignoreTime || Date.now() >= (manualAt(row) as number)
        : isCampaignRow(row)
        ? opts.ignoreTime || isCampaignDue(row.scheduled_date, row.scheduled_time, now)
        : opts.ignoreTime || isInSlotWindow(slotByUser.get(row.user_id) ?? DEFAULT_SLOT, time),
    )
    .filter((row) => (row.platforms ?? []).length > 0)
    // Only publish once the media the channel needs actually exists.
    .filter(mediaReady)
    .slice(0, batchSize);

  let posted = 0;
  let failed = 0;

  for (const row of due) {
    opts.skipIds?.add(row.id);
    try {
      const { results } = await publishItemToChannels(row.user_id, row.id, row.platforms ?? []);
      if (results.some((r) => r.ok)) posted += 1;
      if (results.some((r) => !r.ok)) failed += 1;
    } catch (error) {
      failed += 1;
      console.error("[publish-queue]", error);
      await admin
        .from("content_items")
        .update({ publish_attempts: 3 } as never)
        .eq("id", row.id);
    }
  }

  return { publishChecked: due.length, publishPosted: posted, publishFailed: failed };
}
