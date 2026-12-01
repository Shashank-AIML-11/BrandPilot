import { describe, expect, it } from "vitest";
import { withWebsite, addWebsiteToRows } from "./caption-url";
describe("withWebsite", () => {
  it("appends the link", () => expect(withWebsite("Hello", "loviza.click")).toBe("Hello\n\nhttps://loviza.click"));
  it("does not repeat it", () => expect(withWebsite("Visit www.loviza.click today", "https://loviza.click")).toBe("Visit www.loviza.click today"));
  it("skips when no website", () => expect(withWebsite("Hi", "")).toBe("Hi"));
  it("skips X when too long", () => expect(withWebsite("a".repeat(270), "loviza.click", "twitter_post")).toBe("a".repeat(270)));
  it("maps rows", () => expect(addWebsiteToRows([{ caption: "x", type: "blog" }], "a.com")[0]!.caption).toContain("https://a.com"));
});
