import { describe, it, expect } from "vitest";
import { summariseHistory } from "@/lib/history-summary";

const p = (i: number, type: string, eng: number, imp = 100) => ({ channel: "Instagram", posted_at: `2026-11-${String(10 + (i % 15)).padStart(2, "0")}T06:30:00Z`, text_excerpt: `Post ${i}`, media_type: type, impressions: imp, engagements: eng });
describe("history summary", () => {
  it("says nothing with too little data", () => expect(summariseHistory([p(1, "REEL", 5)]).lines).toEqual([]));
  it("ranks formats and names the top posts", () => {
    const rows = [...[1, 2, 3, 4].map((i) => p(i, "REEL", 50)), ...[5, 6, 7, 8].map((i) => p(i, "IMAGE", 5))];
    const s = summariseHistory(rows);
    expect(s.measured).toBe(8);
    expect(s.lines.join(" ")).toMatch(/best Instagram reel/);
    expect(s.lines.join(" ")).toMatch(/opened with/);
  });
});
