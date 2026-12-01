import { describe, expect, it } from "vitest";
import { posterCopyFor } from "./poster.server";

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
