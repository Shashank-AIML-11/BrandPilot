import { describe, expect, it } from "vitest";
import { withCommentEnding } from "./explainer.server";
import { LAYOUT_BY_ID } from "./explainer-layouts.server";

const scene = (layout: string, voice: string) => ({ layout, voice, title: voice, sub: "", items: [], stats: [], a: [], b: [], img: "" });

describe("reel upgrades", () => {
  it("can end on a comment keyword built from the brand name", () => {
    process.env["EXPLAINER_COMMENT_CTA_SHARE"] = "100";
    const out = withCommentEnding([scene("hook", "a"), scene("statement", "b"), scene("cta_end", "c")], { brandName: "Loviza AI", item: { id: "x1" } });
    const last = out[out.length - 1]!;
    expect(last.btn).toBe("Comment LOVIZA");
    expect(last.voice).toContain("Comment LOVIZA");
    delete process.env["EXPLAINER_COMMENT_CTA_SHARE"];
  });
  it("keeps the website ending when the share is 0", () => {
    process.env["EXPLAINER_COMMENT_CTA_SHARE"] = "0";
    const list = [scene("hook", "a"), scene("statement", "b"), scene("cta_end", "c")];
    expect(withCommentEnding(list, { brandName: "Loviza", item: { id: "x1" } })).toEqual(list);
    delete process.env["EXPLAINER_COMMENT_CTA_SHARE"];
  });
  it("has a dashboard layout that needs three rows and shows no numbers by itself", () => {
    const l = LAYOUT_BY_ID.get("dashboard")!;
    const s = { ...scene("dashboard", "v"), title: "Track it", items: [{ t: "Reach", d: "", i: "" }, { t: "Saves", d: "", i: "" }, { t: "Clicks", d: "", i: "" }] };
    expect(l.ok(s)).toBe(true);
    expect(l.ok({ ...s, items: s.items.slice(0, 2) })).toBe(false);
  });
});

describe("variedEnding", () => {
  it("does not end every reel the same way", async () => {
    const { variedEnding } = await import("./explainer.server");
    const base = [{ layout: "hook" }, { layout: "statement" }, { layout: "cta_end" }] as never[];
    const ends = new Set(Array.from({ length: 24 }, (_, i) => (variedEnding(base, { brandName: "Loviza", website: "https://loviza.click", item: { id: `item-${i}`, title: "Weekly posting plan" } }) as Array<{ voice: string }>)[2]!.voice));
    expect(ends.size).toBeGreaterThanOrEqual(4);
  });
  it("leaves Hindi closing scenes alone", async () => {
    const { variedEnding } = await import("./explainer.server");
    const list = [{ layout: "hook", lang: "hi" }, { layout: "statement" }, { layout: "cta_end" }] as never[];
    expect(variedEnding(list, { brandName: "Loviza", item: { id: "a" } })).toBe(list);
  });
});
