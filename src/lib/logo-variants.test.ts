import { describe, expect, it } from "vitest";
import { recolour, trimPng } from "./logo-tone.server";

const px = (w: number, h: number, set: Array<[number, number, number[]]>) => {
  const data = Buffer.alloc(w * h * 4);
  for (const [x, y, c] of set) c.forEach((v, k) => { data[(y * w + x) * 4 + k] = v; });
  return { width: w, height: h, data };
};

describe("logo variants", () => {
  it("trims transparent margins", () => {
    const t = trimPng(px(10, 10, [[3, 4, [255, 255, 255, 255]], [5, 6, [255, 255, 255, 255]]]));
    expect([t.width, t.height]).toEqual([3, 3]);
  });
  it("turns white letters navy on light backgrounds and keeps colour", () => {
    const out = recolour(px(2, 1, [[0, 0, [255, 255, 255, 255]], [1, 0, [0, 200, 230, 255]]]), false);
    expect([out[0], out[1], out[2]]).toEqual([15, 23, 42]);
    expect([out[4], out[5], out[6]]).toEqual([0, 200, 230]);
  });
  it("also darkens off-white, lightly tinted letters but keeps a saturated cyan", () => {
    const out = recolour(px(2, 1, [[0, 0, [200, 235, 255, 255]], [1, 0, [0, 190, 255, 255]]]), false);
    expect([out[0], out[1], out[2]]).toEqual([15, 23, 42]);
    expect([out[4], out[5], out[6]]).toEqual([0, 190, 255]);
  });
  it("turns dark letters white on dark backgrounds", () => {
    const out = recolour(px(1, 1, [[0, 0, [10, 10, 10, 255]]]), true);
    expect([out[0], out[1], out[2]]).toEqual([255, 255, 255]);
  });
});
