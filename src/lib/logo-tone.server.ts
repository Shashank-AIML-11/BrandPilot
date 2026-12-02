/**
 * Is a brand's logo light or dark? Decides the tile behind the logo in videos, so a white-lettered logo is not
 * placed on a white tile. Reads PNG logos only (the common case); anything else returns null and the caller keeps
 * the default light tile. Never throws.
 */
import { PNG } from "pngjs";

const cache = new Map<string, "light" | "dark" | null>();

export function toneOf(png: { width: number; height: number; data: Uint8Array | Buffer }): "light" | "dark" | null {
  let sum = 0;
  let n = 0;
  const step = Math.max(1, Math.floor((png.width * png.height) / 20000));
  for (let p = 0; p < png.width * png.height; p += step) {
    const i = p * 4;
    const a = png.data[i + 3]! / 255;
    if (a < 0.5) continue;
    sum += 0.2126 * png.data[i]! + 0.7152 * png.data[i + 1]! + 0.0722 * png.data[i + 2]!;
    n += 1;
  }
  if (n < 20) return null;
  return sum / n > 170 ? "light" : "dark";
}

export async function logoTone(url: string | null | undefined): Promise<"light" | "dark" | null> {
  if (!url) return null;
  const key = url.split("?")[0]!;
  if (cache.has(key)) return cache.get(key)!;
  let tone: "light" | "dark" | null = null;
  try {
    const res = await fetch(url);
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 3_000_000 && buf.subarray(1, 4).toString("latin1") === "PNG") tone = toneOf(PNG.sync.read(buf));
    }
  } catch {
    tone = null;
  }
  cache.set(key, tone);
  return tone;
}
