import { describe, expect, it } from "vitest";
import { pickVideoLanguage } from "@/lib/languages";

describe("pickVideoLanguage", () => {
  it("gives every week both languages, and flips the starting language by week", () => {
    const week = (mon: string, wed: string, thu: string) => [
      pickVideoLanguage("English, Hindi", mon, "instagram_reel"),
      pickVideoLanguage("English, Hindi", wed, "product_service_video"),
      pickVideoLanguage("English, Hindi", wed, "youtube_short"),
      pickVideoLanguage("English, Hindi", thu, "tiktok_video"),
    ];
    const a = week("2027-04-12", "2027-04-14", "2027-04-15");
    const b = week("2027-04-19", "2027-04-21", "2027-04-22");
    expect(new Set(a).size).toBe(2);
    expect(new Set(b).size).toBe(2);
    expect(a[0]).not.toBe(b[0]);
  });
  it("is English when the brand does not speak Hindi", () => {
    expect(pickVideoLanguage("English", "2027-04-12", "instagram_reel")).toBe("en");
  });
});
