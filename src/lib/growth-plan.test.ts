import { describe, it, expect } from "vitest";
import { assessmentFrom, assignStages, assignTopics, weekIndexFor, STAGES } from "@/lib/growth-plan";

const base = { postedTotal: 0, hasDocuments: false, hasWebsite: false, strength: null, score: null };
describe("assessment", () => {
  it("classifies new, emerging and established brands", () => {
    expect(assessmentFrom(base).stage).toBe("new");
    expect(assessmentFrom({ ...base, hasWebsite: true }).stage).toBe("emerging");
    expect(assessmentFrom({ ...base, postedTotal: 40 }).stage).toBe("established");
  });
  it("a new brand leans on reach and trust, an established one on conversion", () => {
    const n = assessmentFrom(base).mix, e = assessmentFrom({ ...base, postedTotal: 40 }).mix;
    expect(n.reach).toBeGreaterThan(e.reach);
    expect(e.convert).toBeGreaterThan(n.convert);
  });
  it("people seeing but not acting shifts the mix to conversion", () => {
    const s = { profile: 90, consistency: 80, reach: 70, engagement: 60, customers: 10 };
    const a = assessmentFrom({ ...base, postedTotal: 40, strength: s, score: 50 });
    expect(a.weakSpots).toContain("customers reached");
    expect(a.mix.convert).toBeGreaterThan(assessmentFrom({ ...base, postedTotal: 40 }).mix.convert);
    expect(STAGES.reduce((x, k) => x + a.mix[k], 0)).toBe(100);
  });
});
describe("slots", () => {
  const slots = Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${10 + (i % 7)}`, type: i % 2 ? "instagram_reel" : "linkedin_post", index: Math.floor(i / 7) }));
  it("follows the mix and gives topics without repeating", () => {
    const mix = assessmentFrom(base).mix;
    const st = assignStages(slots, mix);
    const counts = Object.fromEntries(STAGES.map((k) => [k, [...st.values()].filter((v) => v === k).length]));
    expect(counts["reach"]).toBeGreaterThan(counts["convert"]!);
    const topics = STAGES.flatMap((s) => [1, 2, 3, 4, 5].map((n) => ({ stage: s, topic: `${s} ${n}` })));
    const picks = assignTopics(slots, st, topics);
    expect(new Set(picks.map((p) => p.topic)).size).toBe(20);
  });
  it("moves to the next week of the plan", () => {
    expect(weekIndexFor("2026-12-02", "2026-12-04", 4)).toBe(0);
    expect(weekIndexFor("2026-12-02", "2026-12-12", 4)).toBe(1);
    expect(weekIndexFor("2026-12-02", "2027-03-01", 4)).toBe(3);
  });
});
