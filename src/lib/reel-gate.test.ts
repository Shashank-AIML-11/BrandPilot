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
