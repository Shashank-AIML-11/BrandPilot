import { describe, expect, it } from "vitest";
import { imageSize } from "@/lib/image-size";

const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
};
describe("imageSize", () => {
  it("reads PNG", () => expect(imageSize(png(400, 100))).toEqual({ w: 400, h: 100 }));
  it("reads SVG viewBox", () => expect(imageSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 200"><rect/></svg>      '))).toEqual({ w: 800, h: 200 }));
  it("reads JPEG", () => {
    const b = new Uint8Array(40);
    b.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x00, 0x64, 0x01, 0x90]);
    expect(imageSize(b)).toEqual({ w: 400, h: 100 });
  });
  it("reads lossless WebP", () => {
    const b = new Uint8Array(30);
    b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 0, 0, 0, 0, 0x2f]);
    const v = (399) | (99 << 14);
    b[21] = v & 255; b[22] = (v >> 8) & 255; b[23] = (v >> 16) & 255; b[24] = (v >>> 24) & 255;
    expect(imageSize(b)).toEqual({ w: 400, h: 100 });
  });
  it("returns null for junk", () => expect(imageSize(new Uint8Array(40))).toBeNull());
});
