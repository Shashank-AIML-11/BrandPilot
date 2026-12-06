import { describe, expect, it } from "vitest";
import { directPoster, normaliseReview, passes, saferTemplate } from "./art-director";

const png = (n: number) => new Uint8Array([n]);

describe("art director", () => {
  it("normalises messy reviews", () => {
    expect(normaliseReview({ score: "9", unreadable: false, issues: [] }).score).toBe(9);
    expect(normaliseReview({ score: 4 }).unreadable).toBe(true);
    expect(normaliseReview(null).score).toBe(5);
    expect(passes({ score: 8, unreadable: true, issues: [] })).toBe(false);
  });
  it("picks a different safe template each time", () => {
    const a = saferTemplate("color_block", "x", []);
    expect(a).not.toBe("color_block");
    expect(saferTemplate("hero_gradient", "x", ["color_block", "split_photo", "polaroid"])).toBe("circle_ring");
  });
  it("approves a good first render without redoing", async () => {
    let renders = 0;
    const r = await directPoster({ template: "hero_gradient", seed: "a", render: async () => (renders++, png(1)), review: async () => ({ score: 9, unreadable: false, issues: [] }) });
    expect(renders).toBe(1);
    expect(r.rounds).toBe(0);
  });
  it("redoes with another template when text is unreadable, and keeps the best", async () => {
    const seen: Array<string | null> = [];
    const scores = [3, 8];
    const r = await directPoster({
      template: "hero_gradient", seed: "robot",
      render: async (t) => (seen.push(t), png(seen.length)),
      review: async () => ({ score: scores.shift()!, unreadable: scores.length === 1 ? true : false, issues: ["white text on white TV"] }),
    });
    expect(seen.length).toBe(2);
    expect(seen[1]).not.toBe("hero_gradient");
    expect(r.review?.score).toBe(8);
    expect(r.png[0]).toBe(2);
  });
  it("ships the first render when the reviewer is down", async () => {
    const r = await directPoster({ template: null, seed: "s", render: async () => png(7), review: async () => { throw new Error("402"); } });
    expect(r.png[0]).toBe(7);
    expect(r.note).toContain("unavailable");
  });
  it("gives up after max rounds and returns the best", async () => {
    let n = 0;
    const r = await directPoster({ template: null, seed: "s", maxRounds: 2, render: async () => png(++n), review: async () => ({ score: n === 2 ? 6 : 3, unreadable: true, issues: ["busy"] }) });
    expect(n).toBe(3);
    expect(r.png[0]).toBe(2);
  });
});

import { writerChatOptions } from "./ai.server";
describe("writer model switch", () => {
  const save = { p: process.env["TEXT_PROVIDER"], w: process.env["WRITER_MODEL"] };
  it("only switches on OpenRouter when WRITER_MODEL is set", () => {
    process.env["TEXT_PROVIDER"] = "openrouter";
    process.env["WRITER_MODEL"] = "anthropic/claude-sonnet-5.5";
    expect(writerChatOptions({ maxTokens: 5 })).toEqual({ maxTokens: 5, modelOverride: "anthropic/claude-sonnet-5.5" });
    process.env["TEXT_PROVIDER"] = "groq";
    expect(writerChatOptions().modelOverride).toBeUndefined();
    process.env["TEXT_PROVIDER"] = "openrouter";
    delete process.env["WRITER_MODEL"];
    expect(writerChatOptions().modelOverride).toBeUndefined();
    if (save.p === undefined) delete process.env["TEXT_PROVIDER"]; else process.env["TEXT_PROVIDER"] = save.p;
    if (save.w !== undefined) process.env["WRITER_MODEL"] = save.w;
  });
});

import { LAYOUTS } from "./explainer-layouts.server";
import { REEL_RECIPES } from "./variety.server";
describe("reel dna additions", () => {
  it("every recipe step names a real layout", () => {
    const ids = new Set(LAYOUTS.map((l) => l.id));
    for (const r of REEL_RECIPES) for (const step of r.order.split(">").map((x) => x.trim())) expect(ids.has(step), `${r.id}:${step}`).toBe(true);
    expect(REEL_RECIPES.length).toBeGreaterThanOrEqual(20);
  });
});

import { fallbackCta } from "./poster.server";
describe("poster button text", () => {
  it("varies across posts and is not always WhatsApp", () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => fallbackCta({ whatsapp: "9999999999", website: "x.in" }, `item-${i}`, "x.in")));
    expect(seen.size).toBeGreaterThanOrEqual(5);
    expect([...seen].filter((t) => /WhatsApp/.test(t)).length).toBeLessThan(seen.size);
    expect(fallbackCta({}, "a", "")).not.toMatch(/WhatsApp/);
  });
});
