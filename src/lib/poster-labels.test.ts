import { describe, expect, it } from "vitest";
import { isPlaceholderCopy, posterCopyFor } from "./poster.server";

describe("poster copy", () => {
  it("drops template labels the writer copied onto the poster", () => {
    const copy = posterCopyFor(
      { title: "t", summary: "s", image_prompt: "Automate your posts || POINT 1: Daily posts on autopilot || POINT 2: Set up once || POINT 3: Never post again || CTA: Claim your free week" },
      { website: "loviza.click" },
    );
    expect(copy.points.join(" ")).not.toMatch(/POINT/i);
    expect(copy.points[0]).toBe("Daily posts on autopilot");
    expect(copy.cta).toBe("Claim your free week");
  });
});

describe("placeholder copy never reaches a poster", () => {
  it("detects template wording", () => {
    for (const t of ["POINT 1", "point 2", "HEADLINE", "CTA with a bold HEADLINE", "a short punchy headline"]) expect(isPlaceholderCopy(t)).toBe(true);
    expect(isPlaceholderCopy("Post once, never again")).toBe(false);
  });
  it("falls back to the title and summary", () => {
    const c = posterCopyFor({ title: "Consistent marketing for small shops", summary: "Loviza posts for you every day.", image_prompt: "HEADLINE || POINT 1 || POINT 2 || POINT 3 || CTA with a bold HEADLINE" }, { website: "loviza.click" });
    expect(c.points).toEqual([]);
    expect(c.headline).toBe("Consistent marketing for small shops");
    expect(c.subline).toContain("Loviza posts");
    expect(c.cta).not.toMatch(/HEADLINE/);
  });
});
