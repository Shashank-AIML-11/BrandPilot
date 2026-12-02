import { describe, it, expect } from "vitest";
import { btnText } from "@/lib/explainer-layouts.server";
import { toneOf } from "@/lib/logo-tone.server";

describe("button text", () => {
  it("never ends on a dangling word", () => {
    expect(btnText("Grow your brand at just ₹999 per month today")).not.toMatch(/\b(at|just|for|with)$/i);
    expect(btnText("Grow your brand at just")).toBe("Grow your brand");
    expect(btnText("Message us on WhatsApp")).toBe("Message us on WhatsApp");
  });
});
describe("logo tone", () => {
  const px = (r: number, a = 255) => Uint8Array.from(Array.from({ length: 40 * 40 }).flatMap(() => [r, r, r, a]));
  it("white logo is light, black is dark, transparent is unknown", () => {
    expect(toneOf({ width: 40, height: 40, data: px(250) })).toBe("light");
    expect(toneOf({ width: 40, height: 40, data: px(10) })).toBe("dark");
    expect(toneOf({ width: 40, height: 40, data: px(250, 0) })).toBeNull();
  });
});
