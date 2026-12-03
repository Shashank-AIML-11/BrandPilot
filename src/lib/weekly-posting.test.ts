import { describe, expect, it } from "vitest";
import { WEEKLY_POSTING, addDays, firstDayByType, generationDays, repeatSlots, weekdayIndex } from "@/lib/weekly-posting";
import { CONTENT_TYPES, WEEK_PLAN, weeklyContentPlan } from "@/lib/content.server";
import { measuredRows, type Row } from "@/lib/strategy-queue.server";
import { mediaReadyFor } from "@/lib/weekly-repeats.server";

describe("weekly posting allocation", () => {
  it("uses every one of the 11 content types at least once", () => {
    const used = new Set(WEEKLY_POSTING.flat());
    for (const t of CONTENT_TYPES) expect(used.has(t), t).toBe(true);
    expect(used.size).toBe(11);
  });
  it("posts 22 times a week and never the same card on two days in a row", () => {
    expect(WEEKLY_POSTING.flat().length).toBe(22);
    for (let d = 1; d < 7; d++) {
      const prev = new Set(WEEKLY_POSTING[d - 1]);
      for (const t of WEEKLY_POSTING[d]!) expect(prev.has(t), `${t} day ${d + 1}`).toBe(false);
    }
  });
  it("generates each type exactly once, on its first posting day", () => {
    const gen = generationDays().flat();
    expect(gen.length).toBe(11);
    expect(new Set(gen).size).toBe(11);
    const first = firstDayByType();
    expect(first["linkedin_post"]).toBe(0);
    expect(first["blog"]).toBe(6);
    expect(first["youtube_short"]).toBe(2);
  });
  it("repeat slots are exactly the later appearances, for a week that starts on Monday", () => {
    const week = "2026-12-07"; // a Monday
    const orig: Record<string, string> = {};
    const first = firstDayByType();
    for (const [t, d] of Object.entries(first)) orig[t] = addDays(week, d);
    const slots = repeatSlots(week, orig);
    expect(slots.length).toBe(11);
    expect(slots.filter((s) => s.type === "blog").length).toBe(0);
    expect(slots.filter((s) => s.type === "twitter_post").map((s) => s.date)).toEqual(["2026-12-09", "2026-12-12"]);
    expect(slots.filter((s) => s.type === "linkedin_post").map((s) => s.date)).toEqual(["2026-12-10"]);
    expect(slots.some((s) => s.date === orig[s.type])).toBe(false);
  });
  it("follows the weekday table when a week starts mid-week, and skips types without an original", () => {
    const week = "2026-12-03"; // a Thursday
    expect(weekdayIndex(week)).toBe(3);
    const slots = repeatSlots(week, { linkedin_post: "2026-12-07", instagram_reel: "2026-12-07" });
    expect(slots.map((s) => `${s.type}@${s.date}`)).toEqual(["linkedin_post@2026-12-03", "instagram_reel@2026-12-03"]);
  });
  it("feeds the generator: one card of each type across the week", () => {
    const dates = Array.from({ length: 7 }, (_, i) => addDays("2026-12-07", i));
    const plan = weeklyContentPlan(dates);
    for (const t of CONTENT_TYPES) {
      const total = dates.reduce((n, d) => n + (plan[d]?.[t] ?? 0), 0);
      expect(total, t).toBe(1);
    }
    expect(WEEK_PLAN.length).toBe(7);
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("repeat helpers", () => {
  it("knows when media is ready per type", () => {
    const base = { image_url: null, video_url: null, carousel_slides: null, carousel_image_urls: null };
    expect(mediaReadyFor({ ...base, type: "blog" })).toBe(true);
    expect(mediaReadyFor({ ...base, type: "linkedin_post" })).toBe(false);
    expect(mediaReadyFor({ ...base, type: "linkedin_post", image_url: "x" })).toBe(true);
    expect(mediaReadyFor({ ...base, type: "instagram_reel" })).toBe(false);
    expect(mediaReadyFor({ ...base, type: "instagram_reel", video_url: "v" })).toBe(true);
  });
  it("does not count repeat posts as new learning evidence", () => {
    const r = (over: Partial<Row>): Row => ({ user_id: "u", brand_id: "b", scheduled_date: "d", scheduled_time: null, type: "t", title: null, status: "posted", platforms: [], impressions: 1, clicks: 0, engagements: 0, metrics_updated_at: "x", ...over });
    expect(measuredRows([r({}), r({ style_meta: { repeat: true } })]).length).toBe(1);
  });
});
