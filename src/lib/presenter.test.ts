import { describe, it, expect } from "vitest";
import { buildPresenterTimeline, presenterEnabled } from "@/lib/presenter.server";

const plan = { script: "Hello there. We help brands grow. Message us on WhatsApp now.", headline: "Brand growth on autopilot", points: ["Zero effort", "Daily posts", "Real results"], tag: "Growth", cta: "Message us now", language: "en" as const };

describe("presenter reel", () => {
  it("is off unless switched on and configured", () => {
    expect(presenterEnabled()).toBe(false);
  });
  it("puts the presenter clip at the bottom and the WhatsApp end card on top", () => {
    const t = buildPresenterTimeline({ heygenUrl: "https://x/y.mp4", seconds: 12, plan, brandName: "LOVIZA", website: "https://www.loviza.click/", whatsapp: "9266014951", logoUrl: null }, false);
    const tracks = t.timeline.tracks as Array<{ clips: Array<Record<string, any>> }>;
    expect(tracks[0]!.clips[0]!.asset.html).toContain("WhatsApp now +91 92660 14951");
    expect(tracks[0]!.clips[0]!.start).toBeCloseTo(9.4);
    expect(tracks.at(-1)!.clips[0]!.asset.type).toBe("video");
    expect(tracks[1]!.clips).toHaveLength(3);
    expect(t.output.size).toEqual({ width: 720, height: 1280 });
  });
  it("falls back to the website when there is no WhatsApp number", () => {
    const t = buildPresenterTimeline({ heygenUrl: "https://x/y.mp4", seconds: 10, plan, brandName: "LOVIZA", website: "https://www.loviza.click/", logoUrl: null }, false);
    expect((t.timeline.tracks as any)[0].clips[0].asset.html).toContain("loviza.click");
  });
});

import { presenterTurn } from "@/lib/presenter.server";
describe("presenter share", () => {
  it("uses the presenter on some reel days, not all", () => {
    const days = Array.from({ length: 60 }, (_, i) => `b1:2026-12-${String((i % 28) + 1).padStart(2, "0")}-${i}`);
    const n = days.filter((d) => presenterTurn(d)).length;
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThan(45);
    expect(presenterTurn("x")).toBe(presenterTurn("x"));
  });
});

import { engagementContext, UNIVERSAL } from "@/lib/engagement-intel";
describe("engagement intelligence", () => {
  it("adds universal and platform factors, and none for unknown types", () => {
    const c = engagementContext(["instagram_reel", "linkedin_post"]);
    expect(c).toContain("Instagram Reel");
    expect(c).toContain("LinkedIn post");
    expect(c).toContain(UNIVERSAL[0]!.rule);
    expect(engagementContext(["nope"])).not.toContain("nope:");
  });
});
