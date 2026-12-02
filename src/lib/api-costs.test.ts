import { describe, expect, it } from "vitest";
import { costOf, llmCost } from "./api-costs";
describe("api costs", () => {
  it("prices a fal image", () => expect(costOf("fal_image", 1)).toBeCloseTo(0.04, 3));
  it("prices fal video by second", () => expect(costOf("fal_video", 6)).toBeCloseTo(0.36, 3));
  it("prices a 15s presenter at Avatar IV by default", () => expect(costOf("heygen_render", 15)).toBeCloseTo(1.2075, 3));
  it("prices a 15s Shotstack render with voice", () => expect(costOf("shotstack_render", 15)).toBeCloseTo(0.065, 3));
  it("stock is free", () => expect(costOf("pixabay_call")).toBe(0));
  it("prices tokens", () => expect(llmCost(10000, 2000)).toBeGreaterThan(0));
});
import { solidPng } from "./solid-png";
describe("solidPng", () => {
  it("makes a PNG", () => expect(solidPng("#112233", 4, 4)[0]).toBe(0x89));
});
