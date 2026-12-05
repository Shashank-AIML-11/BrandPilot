import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The Content Calendar toolbar is frozen as approved on 5 Dec 2026:
 *   tabs: Generated / Reviewed - Ready to Post / Posted
 *   buttons, left to right: Select all, Remove from Calendar, Move to, Copy to, Share on WhatsApp, Post now
 * (Share on WhatsApp was added on purpose on 5 Dec 2026 at the owner's request.)
 * Changing the order or the wording must be a deliberate decision, so this test fails until it is updated on purpose.
 */
const src = readFileSync("src/routes/_authenticated/calendar.tsx", "utf8");

describe("calendar toolbar (frozen)", () => {
  it("keeps the approved button order", () => {
    const at = (t: string) => src.indexOf(t);
    const order = ['"Clear selection"', "Remove from Calendar\n", "Move to\n", "Copy to\n", "Share on WhatsApp\n", 'reviewTab === "posted" ? "Post again" : "Post now"'].map(at);
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("keeps the three tab names", () => {
    expect(src).toContain('{ id: "generated", label: "Generated" }');
    expect(src).toContain('{ id: "reviewed", label: "Reviewed - Ready to Post" }');
    expect(src).toContain('{ id: "posted", label: "Posted" }');
  });
  it("lets a card be dragged to another day to make a copy", () => {
    expect(src).toContain("draggable={!rendering}");
    expect(src).toContain("dropCopy(id, key)");
  });
});
