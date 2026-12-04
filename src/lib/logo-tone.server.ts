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

/* ---------------------------------------------------------------- wordmark variants (no tile) */

type RGBA = { width: number; height: number; data: Uint8Array | Buffer };

/** Trims transparent margins so the logo sits tight and evenly, whatever the original padding. */
export function trimPng(png: RGBA): { width: number; height: number; data: Buffer } {
  let minX = png.width, minY = png.height, maxX = -1, maxY = -1;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (png.data[(y * png.width + x) * 4 + 3]! > 24) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { width: png.width, height: png.height, data: Buffer.from(png.data) };
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const s = ((y + minY) * png.width + (x + minX)) * 4;
      png.data.slice(s, s + 4).forEach((v, k) => { out[(y * w + x) * 4 + k] = v; });
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Recolours the plain letters of a logo, keeping its strongly coloured parts (such as a cyan "AI").
 * `onDark` true: dark letters become white. false: light letters become navy.
 * "Plain" means low saturation, so off-white or lightly tinted letters (e.g. #E6F4FF) count too; a raw RGB-range
 * test missed those and left near-white letters invisible on light scenes.
 */
export function recolour(png: RGBA, onDark: boolean): Buffer {
  const out = Buffer.from(png.data);
  const plain = (r: number, g: number, b: number) => {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    return max === 0 || (max - min) / max < 0.35;
  };
  for (let i = 0; i < png.width * png.height; i += 1) {
    if (out[i * 4 + 3]! === 0) continue;
    const r = out[i * 4]!, g = out[i * 4 + 1]!, b = out[i * 4 + 2]!;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (!plain(r, g, b)) continue;
    if (onDark && lum < 130) { out[i * 4] = 255; out[i * 4 + 1] = 255; out[i * 4 + 2] = 255; }
    if (!onDark && lum > 130) { out[i * 4] = 15; out[i * 4 + 1] = 23; out[i * 4 + 2] = 42; }
  }
  return out;
}

const variantCache = new Map<string, { ink: string | null; white: string | null; ratio: number }>();

/**
 * Two ready-to-use copies of the brand logo, trimmed tight: `ink` for light backgrounds and `white` for dark ones.
 * Saved once in the brand's storage and signed for the render. Returns nulls on any problem (callers keep the tile).
 */
export async function logoVariants(
  admin: unknown,
  ctx: { userId: string; brandId: string | null },
  url: string | null | undefined,
): Promise<{ ink: string | null; white: string | null; ratio: number }> {
  const none = { ink: null, white: null, ratio: 3 };
  if (!url || !ctx.userId) return none;
  const key = `${ctx.brandId ?? "none"}|${url.split("?")[0]}`;
  const hit = variantCache.get(key);
  if (hit) return hit;
  try {
    const res = await fetch(url);
    if (!res.ok) return none;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 3_000_000 || buf.subarray(1, 4).toString("latin1") !== "PNG") return none;
    const trimmed = trimPng(PNG.sync.read(buf));
    const bucket = (admin as import("@supabase/supabase-js").SupabaseClient).storage.from("content-media");
    const root = `${ctx.userId}/brand/${ctx.brandId ?? "none"}/logo`;
    const make = async (name: string, onDark: boolean) => {
      const png = new PNG({ width: trimmed.width, height: trimmed.height });
      recolour(trimmed, onDark).copy(png.data);
      const path = `${root}-${name}.png`;
      const up = await bucket.upload(path, PNG.sync.write(png), { contentType: "image/png", upsert: true });
      if (up.error) return null;
      return (await bucket.createSignedUrl(path, 60 * 60 * 6)).data?.signedUrl ?? null;
    };
    const out = { ink: await make("ink", false), white: await make("white", true), ratio: trimmed.width / trimmed.height };
    if (out.ink && out.white) variantCache.set(key, out);
    return out.ink && out.white ? out : none;
  } catch {
    return none;
  }
}
