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
