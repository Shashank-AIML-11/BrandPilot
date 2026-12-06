import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { lumaStats, protectTextZone, scrimStrength, trimLogo } from "@/lib/photo-contrast.server";
import { imageSize } from "@/lib/image-size";

const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i += 1) { p.data[i * 4] = rgb[0]; p.data[i * 4 + 1] = rgb[1]; p.data[i * 4 + 2] = rgb[2]; p.data[i * 4 + 3] = 255; }
  return p;
};

describe("scrimStrength", () => {
  it("shades a bright background more than a dark one", () => {
    expect(scrimStrength(0.85, 0.8)).toBeGreaterThan(scrimStrength(0.15, 0)); 
    expect(scrimStrength(0.1, 0)).toBeGreaterThanOrEqual(0.38);
    expect(scrimStrength(1, 1)).toBeLessThanOrEqual(0.9);
  });
});

describe("protectTextZone", () => {
  it("darkens the lower part of a white photo", async () => {
    const white = new Uint8Array(PNG.sync.write(solid(60, 80, [250, 250, 250])));
    const out = await protectTextZone(white, 60, 80);
    const png = PNG.sync.read(Buffer.from(out));
    const stats = lumaStats(png.data, png.width, png.height, 40);
    expect(stats.mean).toBeLessThan(0.45);
  });
});

describe("trimLogo", () => {
  it("crops transparent margins around a logo", () => {
    const p = new PNG({ width: 200, height: 100 });
    for (let y = 40; y < 60; y += 1) for (let x = 80; x < 120; x += 1) { const i = (y * 200 + x) * 4; p.data[i] = 20; p.data[i + 1] = 20; p.data[i + 2] = 20; p.data[i + 3] = 255; }
    const out = trimLogo(new Uint8Array(PNG.sync.write(p)));
    const size = imageSize(out)!;
    expect(size.w).toBeLessThan(60);
    expect(size.h).toBeLessThan(40);
  });
  it("leaves a full logo alone", () => {
    const full = new Uint8Array(PNG.sync.write(solid(50, 20, [10, 10, 10])));
    expect(trimLogo(full)).toBe(full);
  });
});
