/**
 * The weekly posting allocation. One generation makes ONE card of each of the 11 content types;
 * this table says on which day of that week each card is posted. A card listed on more than one
 * day is posted again on the later days (a repeat). Index 0 is Monday: the table is by weekday, so a week that starts on another day still follows it.
 *
 * Pure data and helpers only (no server imports), so it can be tested and shared.
 */
export const WEEKLY_POSTING: readonly (readonly string[])[] = [
  ["linkedin_post", "twitter_post", "instagram_reel", "facebook_post"], // Day 1
  ["carousel", "instagram_post", "pinterest"], // Day 2
  ["twitter_post", "product_service_video", "youtube_short"], // Day 3
  ["linkedin_post", "instagram_reel", "tiktok_video"], // Day 4
  ["carousel", "facebook_post", "youtube_short"], // Day 5
  ["instagram_post", "twitter_post", "tiktok_video"], // Day 6
  ["blog", "product_service_video", "pinterest"], // Day 7
];

/** The weekday (0 = Monday) each type is first posted. The card itself is generated for that day. */
export function firstDayByType(): Record<string, number> {
  const out: Record<string, number> = {};
  WEEKLY_POSTING.forEach((types, day) => {
    for (const t of types) if (out[t] === undefined) out[t] = day;
  });
  return out;
}

/** Generation plan: which types are generated for each day (their first appearance). */
export function generationDays(): string[][] {
  const first = firstDayByType();
  return WEEKLY_POSTING.map((types, day) => types.filter((t) => first[t] === day));
}

/** 0 = Monday ... 6 = Sunday, for an ISO date (YYYY-MM-DD). */
export function weekdayIndex(date: string): number {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) ? (new Date(t).getUTCDay() + 6) % 7 : 0;
}

/**
 * The repeat posts for a 7-day window starting at `weekStart`: every (date, type) slot of the
 * allocation (by weekday) except the date the card itself was generated for.
 * `originalDate` maps each type to the date of its original card; types without one are skipped.
 */
export function repeatSlots(weekStart: string, originalDate: Record<string, string>): Array<{ type: string; date: string }> {
  const out: Array<{ type: string; date: string }> = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(weekStart, i);
    for (const type of WEEKLY_POSTING[weekdayIndex(date)] ?? []) {
      if (originalDate[type] && originalDate[type] !== date) out.push({ type, date });
    }
  }
  return out;
}

export const REPEAT_PLACEHOLDER_TITLE = "Repeat (waiting for the original card)";

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
