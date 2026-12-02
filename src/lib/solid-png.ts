import { PNG } from "pngjs";

/** A plain one-colour PNG, used as the poster background when no photo is available. */
export function solidPng(hex: string, width: number, height: number): Uint8Array {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1]!, 16) : 0x0f172a;
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i += 1) {
    png.data[i * 4] = (n >> 16) & 255;
    png.data[i * 4 + 1] = (n >> 8) & 255;
    png.data[i * 4 + 2] = n & 255;
    png.data[i * 4 + 3] = 255;
  }
  return new Uint8Array(PNG.sync.write(png));
}
