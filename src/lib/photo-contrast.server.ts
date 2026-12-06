/**
 * Keeps poster text readable over photos, and trims dead space around logos. Server-only, no native image library:
 * photos are measured and darkened by drawing them with resvg, logos are cropped with pngjs.
 */
import { PNG } from "pngjs";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

export function mimeOf(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  return "image/png";
}

/** How dark the shade behind the text must be (0.35 to 0.9), from the brightness and the share of very bright pixels where the text sits. Pure. */
export function scrimStrength(mean: number, brightShare: number): number {
  const s = 0.38 + Math.max(0, mean - 0.25) * 0.9 + brightShare * 0.5;
  return Math.round(Math.min(0.9, Math.max(0.38, s)) * 100) / 100;
}

/** Mean brightness (0 to 1) and share of pixels brighter than 0.72, for the lower part of the picture. Pure. */
export function lumaStats(rgba: Uint8Array, width: number, height: number, fromRow: number): { mean: number; bright: number } {
  let sum = 0;
  let bright = 0;
  let n = 0;
  for (let y = fromRow; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const l = (0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!) / 255;
      sum += l;
      if (l > 0.72) bright += 1;
      n += 1;
    }
  }
  return n ? { mean: sum / n, bright: bright / n } : { mean: 0.5, bright: 0 };
}

/**
 * Returns the photo drawn at w x h (cropped to fill) with a dark shade over the lower part, as strong as that part
 * of THIS photo needs. A bright wall, TV or sky behind the headline gets a heavy shade; a dark photo a light one.
 * Falls back to the original photo if anything fails.
 */
export async function protectTextZone(photo: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  try {
    const { Resvg } = await import("@resvg/resvg-js");
    const href = `data:${mimeOf(photo)};base64,${b64(photo)}`;
    const small = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="48" height="60" viewBox="0 0 48 60"><image href="${href}" x="0" y="0" width="48" height="60" preserveAspectRatio="xMidYMid slice"/></svg>`).render();
    const { mean, bright } = lumaStats(small.pixels, small.width, small.height, Math.round(small.height * 0.38));
    const a = scrimStrength(mean, bright);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050a14" stop-opacity="${(a * 0.3).toFixed(2)}"/><stop offset="0.3" stop-color="#050a14" stop-opacity="${(a * 0.45).toFixed(2)}"/><stop offset="0.5" stop-color="#050a14" stop-opacity="${(a * 0.85).toFixed(2)}"/><stop offset="1" stop-color="#050a14" stop-opacity="${a.toFixed(2)}"/></linearGradient></defs><image href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
    return new Resvg(svg, { fitTo: { mode: "width", value: w }, font: { loadSystemFonts: false } }).render().asPng();
  } catch (error) {
    console.error("[poster] could not shade the photo for readability", error instanceof Error ? error.message : error);
    return photo;
  }
}

/** Crops transparent or white margins off a PNG logo so the logo itself fills its space. Other formats and failures return the input unchanged. */
export function trimLogo(bytes: Uint8Array): Uint8Array {
  try {
    if (mimeOf(bytes) !== "image/png") return bytes;
    const png = PNG.sync.read(Buffer.from(bytes));
    const { width, height, data } = png;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const a = data[i + 3]!;
        const white = data[i]! > 245 && data[i + 1]! > 245 && data[i + 2]! > 245;
        if (a > 12 && !white) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return bytes;
    const pad = Math.round(Math.max(width, height) * 0.01);
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    if (cw >= width * 0.98 && ch >= height * 0.98) return bytes;
    const out = new PNG({ width: cw, height: ch });
    PNG.bitblt(png, out, minX, minY, cw, ch, 0, 0);
    return new Uint8Array(PNG.sync.write(out));
  } catch {
    return bytes;
  }
}
