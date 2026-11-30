import { describe, expect, it } from "vitest";
import { applyCampaign, campaignContext, campaignOf, campaignQuota, groupByDate, isCampaignDue, validateCampaign, CAMPAIGN_KEY } from "./campaign";

const entries = [
  { date: "2026-12-02", type: "linkedin_post", time: "09:00", topic: "Topic A is here" },
  { date: "2026-12-02", type: "linkedin_post", time: "15:30", topic: "Topic B is here" },
  { date: "2026-12-02", type: "instagram_post", time: "20:00", topic: "Topic C is here" },
];

describe("campaign", () => {
  it("round-trips through a job's content_plan", () => {
    const plan = { [CAMPAIGN_KEY]: groupByDate(entries), [`${CAMPAIGN_KEY}_autopost`]: true };
    const back = campaignOf(plan);
    expect(back["2026-12-02"]).toHaveLength(3);
    expect(campaignOf({})).toEqual({});
  });

  it("counts a quota per date and format", () => {
    const q = campaignQuota(entries, ["linkedin_post", "instagram_post", "blog"]);
    expect(q["2026-12-02"]).toEqual({ linkedin_post: 2, instagram_post: 1, blog: 0 });
  });

  it("gives rows their card time, in order, and marks them as campaign cards", () => {
    const rows = applyCampaign(
      [
        { scheduled_date: "2026-12-02", type: "linkedin_post" },
        { scheduled_date: "2026-12-02", type: "linkedin_post" },
        { scheduled_date: "2026-12-02", type: "instagram_post", style_meta: { q: { score: 8 } } },
        { scheduled_date: "2026-12-03", type: "blog" },
      ],
      groupByDate(entries),
      true,
    );
    expect((rows as Array<Record<string, unknown>>).map((r) => r["scheduled_time"])).toEqual(["09:00", "15:30", "20:00", undefined]);
    expect((rows[2]!.style_meta as Record<string, unknown>)["campaign"]).toBe(true);
    expect((rows[2]!.style_meta as { q: unknown }).q).toEqual({ score: 8 });
    expect(rows[3]!.style_meta).toBeUndefined();
  });

  it("lists the topics for the writer", () => {
    expect(campaignContext(groupByDate(entries), ["2026-12-02"])).toContain("Topic B is here");
    expect(campaignContext({}, ["2026-12-02"])).toBe("");
  });

  it("is due from its time until six hours later, never before", () => {
    const at = (time: string) => ({ today: "2026-12-02", time });
    expect(isCampaignDue("2026-12-02", "09:00", at("08:59:00"))).toBe(false);
    expect(isCampaignDue("2026-12-02", "09:00", at("09:00:00"))).toBe(true);
    expect(isCampaignDue("2026-12-02", "09:00", at("14:59:00"))).toBe(true);
    expect(isCampaignDue("2026-12-02", "09:00", at("15:00:00"))).toBe(false);
    expect(isCampaignDue("2026-12-01", "20:00", { today: "2026-12-02", time: "01:00:00" })).toBe(true);
  });

  it("reports unfinished rows", () => {
    const r = validateCampaign([{ date: "", type: "linkedin_post", time: "09:00", topic: "A long enough topic" }]);
    expect(r.problems[0]).toContain("Row 1");
    expect(validateCampaign(entries).problems).toEqual([]);
  });
});
