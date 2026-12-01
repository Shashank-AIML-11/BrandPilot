import { describe, expect, it } from "vitest";
import { speakable } from "./explainer.server";
import { subjectWords } from "./stock-media.server";

describe("speakable", () => {
  it("spells out abbreviations a voice misreads", () => {
    expect(speakable("Welcome to Jaipur Brass Co.")).toBe("Welcome to Jaipur Brass Company.");
    expect(speakable("Shah Pvt. Ltd. makes lamps")).toBe("Shah Private Limited makes lamps");
    expect(speakable("Tea & coffee")).toBe("Tea and coffee");
    expect(speakable("Coffee shop")).toBe("Coffee shop");
  });
});
describe("subjectWords", () => {
  it("ignores words that match any clip", () => {
    expect(subjectWords("man working hands")).toEqual([]);
    expect(subjectWords("artisan hands brass")).toEqual(["artisan", "brass"]);
  });
});

import { anchorWords } from "./stock-media.server";
describe("anchorWords", () => {
  it("keeps only words that name the product", () => {
    expect(anchorWords("handmade craft artisan hands")).toEqual([]);
    expect(anchorWords("artisan hands brass lamp")).toEqual(["brass", "lamp"]);
  });
});
