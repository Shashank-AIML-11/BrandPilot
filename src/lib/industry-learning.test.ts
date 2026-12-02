import { describe, it, expect } from "vitest";
import { rollUp, industryKey } from "@/lib/industry-learning.server";
import { scoreFrom, plainInsights } from "@/lib/brand-strength.server";

describe("industry patterns", () => {
  const mk = (brand: string, n: number) => Array.from({ length: n }, () => ({ brandId: brand, industry: "cafe", type: "instagram_reel", hour: 19, outcome: 50 }));
  it("keeps a pattern only when enough different brands and posts back it", () => {
    expect(rollUp([...mk("a", 6), ...mk("b", 6)])).toEqual([]);
    const ok = rollUp([...mk("a", 4), ...mk("b", 4), ...mk("c", 4)]);
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ industry: "cafe", content_type: "instagram_reel", brands: 3, pieces: 12, best_hour: 19 });
    expect(JSON.stringify(ok)).not.toContain("brandId");
  });
  it("normalises industry names", () => {
    expect(industryKey("  Cafe / Coffee!! ")).toBe("cafe / coffee");
  });
});

describe("brand strength", () => {
  it("scores a new brand low and a busy, converting brand high", () => {
    const fresh = scoreFrom({ profile: 80, posts14: 0, impressions: 0, engagements: 0, whatsappTaps: 0, siteVisits: 0, platformClicks: 0 });
    const busy = scoreFrom({ profile: 100, posts14: 12, impressions: 8000, engagements: 500, whatsappTaps: 20, siteVisits: 10, platformClicks: 20 });
    expect(fresh.score).toBe(8);
    expect(busy.score).toBeGreaterThan(90);
    expect(fresh.components.map((c) => c.weight).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("explains in plain words, with numbers behind every sentence", () => {
    const r = (type: string, wa: number, presenter = false) => ({ type, scheduled_time: "19:00:00", style_meta: presenter ? { presenter: {} } : null, impressions: 100, wa, site: 0 });
    const out = plainInsights([r("instagram_reel", 6, true), r("instagram_reel", 2), r("linkedin_post", 0), r("linkedin_post", 0)]);
    expect(out.join(" ")).toContain("3.0×");
    expect(plainInsights([])[0]).toContain("Nothing has been published");
    expect(plainInsights([r("linkedin_post", 0)])[0]).toContain("No WhatsApp taps");
  });
});
