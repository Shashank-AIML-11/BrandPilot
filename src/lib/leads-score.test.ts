import { describe, expect, it } from "vitest";
import { fallbackMessage, instagramSearchLink, scoreLead, whatsappLink, whatsappNumber } from "./leads-score";

describe("whatsappNumber", () => {
  it("accepts Indian mobiles in common shapes", () => {
    expect(whatsappNumber("+91 98765 43210")).toBe("919876543210");
    expect(whatsappNumber("098765 43210")).toBe("919876543210");
    expect(whatsappNumber("9876543210")).toBe("919876543210");
  });
  it("rejects landlines and junk", () => {
    expect(whatsappNumber("+91 80 4123 4567")).toBeNull();
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
});

describe("whatsappLink", () => {
  it("encodes the message", () => {
    expect(whatsappLink("9876543210", "Hi there & hello")).toBe("https://wa.me/919876543210?text=Hi%20there%20%26%20hello");
    expect(whatsappLink("080 4123 4567", "x")).toBeNull();
  });
});

describe("scoreLead", () => {
  it("scores a thin online presence high", () => {
    const r = scoreLead({ rating: 3.9, reviews: 12, photos: 2, website: null, phone: "9876543210" });
    expect(r.score).toBe(10);
    expect(r.reasons).toContain("no website");
  });
  it("scores a well-covered business low", () => {
    expect(scoreLead({ rating: 4.7, reviews: 800, photos: 10, website: "https://x.in", phone: "080 4123 4567" }).score).toBe(0);
  });
});

describe("helpers", () => {
  it("builds an Instagram lookup and fallback messages", () => {
    expect(instagramSearchLink("Brew Cafe", "12 MG Road, Whitefield, Bengaluru, Karnataka")).toContain("instagram.com");
    expect(fallbackMessage("Brew Cafe", false)).toContain("Brew Cafe");
    expect(fallbackMessage("Brew Cafe", true)).toContain("free mein");
  });
});
