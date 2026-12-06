import { describe, expect, it } from "vitest";
import { brandWordsOf, gateFeedback, genericScenes } from "./reel-gate";
import { mp3Seconds } from "./sarvam-tts.server";

const bw = brandWordsOf("Sharma Brass Handicrafts diya lamp pooja thali brass idols");

describe("genericScenes", () => {
  it("flags stock phrases and banned openers", () => {
    const f = genericScenes([{ voice: "Boost your sales today", title: "" }, { voice: "Stop wasting time on manual tasks" }], bw);
    expect(f.map((x) => x.index)).toEqual([0, 1]);
  });
  it("flags a hook longer than 10 words", () => {
    const f = genericScenes([{ voice: "Did you know that most shop owners lose customers every single night at home" }], bw);
    expect(f[0]?.why).toMatch(/hook/);
  });
  it("flags a middle scene that never names the brand's own things", () => {
    const f = genericScenes([{ voice: "Diya ka sahi rate kya hai?" }, { voice: "People always want better quality in every purchase" }, { voice: "Visit us" }], bw);
    expect(f.map((x) => x.index)).toEqual([1]);
  });
  it("passes a specific script", () => {
    expect(genericScenes([{ voice: "Diwali diya stock khatam?" }, { voice: "Our brass diya lamp ships in two days" }, { voice: "Message us now" }], bw)).toEqual([]);
  });
  it("feedback quotes the offending line", () => {
    const sc = [{ voice: "Boost your sales today" }];
    expect(gateFeedback(genericScenes(sc, bw), sc)).toContain("Boost your sales");
  });
});

describe("mp3Seconds", () => {
  it("reads length from a constant-bit-rate header", () => {
    // MPEG2 layer III, 32 kbps, 24 kHz: header FF F3 20 C4, 4000 bytes ~ 1 second
    const b = new Uint8Array(4000);
    b.set([0xff, 0xf3, 0x40, 0xc4], 0); // bitrate index 4 = 32 kbps (MPEG2)
    expect(mp3Seconds(b)).toBeCloseTo(1, 1);
  });
  it("returns null for junk", () => {
    expect(mp3Seconds(new Uint8Array(500))).toBeNull();
  });
});

describe("price without an amount", () => {
  it("flags a price with no figure and accepts one with a figure", async () => {
    const { genericScenes } = await import("@/lib/reel-gate");
    expect(genericScenes([{ voice: "Discover 44 content types for just INR.", title: "", sub: "" }]).length).toBe(1);
    expect(genericScenes([{ voice: "Plans start at INR 1,499 a month.", title: "", sub: "" }]).length).toBe(0);
  });
});

describe("generic copy found in real reviewed reels", () => {
  it("flags stock phrases and a headline that repeats the voice", async () => {
    const { genericScenes } = await import("./reel-gate");
    const bad = [
      { voice: "Hook line here today", title: "Hook" },
      { voice: "Engage your audience today with posts.", title: "Other words entirely" },
      { voice: "Imagine vibrant colours for your shop.", title: "Colours" },
      { voice: "Join Acme Today and grow", title: "Join" },
      { voice: "Focus on running your business.", title: "Focus" },
      { voice: "Your first post takes three minutes", title: "Your first post takes three minutes" },
    ];
    const f = genericScenes(bad, []);
    expect(f.map((x) => x.index)).toEqual([1, 2, 3, 4, 5]);
  });
  it("lets a concrete, different headline pass", async () => {
    const { genericScenes } = await import("./reel-gate");
    expect(genericScenes([{ voice: "Posting daily is hard", title: "Hook" }, { voice: "A week of posts takes three minutes", title: "7 posts, 3 minutes" }], [])).toEqual([]);
  });
});
