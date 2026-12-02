import { describe, expect, it } from "vitest";
import { withWebsite, addWebsiteToRows, withContact, whatsappLink } from "./caption-url";
describe("withWebsite", () => {
  it("appends the link", () => expect(withWebsite("Hello", "loviza.click")).toBe("Hello\n\n🌐 https://loviza.click"));
  it("does not repeat it", () => expect(withWebsite("Visit www.loviza.click today", "https://loviza.click")).toBe("Visit www.loviza.click today"));
  it("skips when no website", () => expect(withWebsite("Hi", "")).toBe("Hi"));
  it("skips X when too long", () => expect(withWebsite("a".repeat(270), "loviza.click", "twitter_post")).toBe("a".repeat(270)));
  it("maps rows", () => expect(addWebsiteToRows([{ caption: "x", type: "blog" }], "a.com")[0]!.caption).toContain("https://a.com"));
  it("builds wa.me links", () => {
    expect(whatsappLink("+91 98765 43210")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("98765 43210")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("n/a")).toBe("");
  });
  it("adds both lines once", () => {
    const c = withContact("Hi", { website: "loviza.click", whatsapp: "9876543210" });
    expect(c).toContain("🌐 https://loviza.click");
    expect(c).toContain("💬 WhatsApp: https://wa.me/919876543210");
    expect(withContact(c, { website: "loviza.click", whatsapp: "9876543210" })).toBe(c);
  });
});

import { encodeItemId, decodeItemId, parseTrackedCode, isBotAgent, withUtm } from "@/lib/tracked-links";
describe("tracked links", () => {
  const id = "6f1c2a9e-3b7d-4e58-9a10-0c4d5e6f7a8b";
  it("round-trips an item id through the short code", () => {
    const code = encodeItemId(id);
    expect(code).toHaveLength(22);
    expect(decodeItemId(code)).toBe(id);
    expect(parseTrackedCode(`${code}w`)).toEqual({ itemId: id, kind: "whatsapp" });
    expect(parseTrackedCode(`${code}s`)).toEqual({ itemId: id, kind: "site" });
    expect(parseTrackedCode("nope")).toBeNull();
  });
  it("replaces plain contact lines with tracked ones, once", () => {
    const base = "https://test.app.loviza.click";
    const plain = withContact("Hello\n\n🌐 https://brand.com\n💬 WhatsApp: https://wa.me/919266014951", { website: "brand.com", whatsapp: "9266014951" });
    const out = withContact(plain, { website: "brand.com", whatsapp: "9266014951", track: { base, itemId: id } });
    expect(out).toContain(`${base}/r/${encodeItemId(id)}s`);
    expect(out).toContain(`${base}/r/${encodeItemId(id)}w`);
    expect(out).not.toContain("wa.me");
    expect(out.match(/🌐/g)).toHaveLength(1);
    expect(withContact(out, { website: "brand.com", whatsapp: "9266014951", track: { base, itemId: id } })).toBe(out);
  });
  it("ignores link-preview robots and adds source tags to the website", () => {
    expect(isBotAgent("WhatsApp/2.23")).toBe(true);
    expect(isBotAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isBotAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(withUtm("https://brand.com/", id)).toContain("utm_source=loviza");
  });
});
