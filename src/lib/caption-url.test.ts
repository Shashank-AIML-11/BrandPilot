import { describe, expect, it } from "vitest";
import { withWebsite, addWebsiteToRows, withContact, whatsappLink } from "./caption-url";
describe("withWebsite", () => {
  it("appends the link", () => expect(withWebsite("Hello", "loviza.click")).toBe("Hello\n\n🌐 https://loviza.click"));
  it("does not repeat it", () => expect(withWebsite("Visit www.loviza.click today", "https://loviza.click")).toBe("Visit www.loviza.click today"));
  it("skips when no website", () => expect(withWebsite("Hi", "")).toBe("Hi"));
  it("shortens an over-long X caption to keep the website", () => expect(withWebsite("a ".repeat(135), "loviza.click", "twitter_post")).toContain("https://loviza.click"));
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

import { encodeItemId, decodeItemId, parseTrackedCode, isBotAgent, withUtm, shortItemCode, shortCodePrefix, idRangeForPrefix } from "@/lib/tracked-links";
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
    expect(out).toContain(`${base}/r/${shortItemCode(id)}s`);
    expect(out).toContain(`${base}/r/${shortItemCode(id)}w`);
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

describe("X posts keep their links", () => {
  it("shortens a long caption so website and WhatsApp both fit", () => {
    const body = "Wondering how to grow your brand easily? LOVIZA lets you manage everything on autopilot. This is essential for busy marketers looking for automated solutions. For inquiries, message us on WhatsApp at 8904002195!";
    const out = withContact(body, { website: "loviza.click", whatsapp: "8904002195" }, "twitter_post");
    expect(out).toContain("loviza.click");
    expect(out).toContain("wa.me/918904002195");
  });
});

describe("short tracked codes", () => {
  const id = "0f4c2a9e-7b31-4d58-9a06-3e8d1c5b7f20";
  it("is 7 characters and resolves back to the id's start", () => {
    const code = shortItemCode(id);
    expect(code).toHaveLength(7);
    const prefix = shortCodePrefix(code)!;
    expect(id.replace(/-/g, "").startsWith(prefix)).toBe(true);
    const { lo, hi } = idRangeForPrefix(prefix);
    expect(id >= lo && id <= hi).toBe(true);
    expect(parseTrackedCode(`${code}s`)).toEqual({ prefix, kind: "site" });
  });
});
