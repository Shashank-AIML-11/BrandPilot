/** Width and height of a PNG, JPEG, WebP, GIF or SVG image, or null when unreadable. Pure, so it is safe to test. */
export function imageSize(bytes: Uint8Array): { w: number; h: number } | null {
  const n = bytes.length;
  if (n < 24) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ok = (w: number, h: number) => (w > 0 && h > 0 ? { w, h } : null);
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ok(dv.getUint32(16), dv.getUint32(20));
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return ok(dv.getUint16(6, true), dv.getUint16(8, true));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < n) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return ok(dv.getUint16(i + 7), dv.getUint16(i + 5));
      i += 2 + dv.getUint16(i + 2);
    }
    return null;
  }
  const tag = (o: number, s: string) => [...s].every((c, k) => bytes[o + k] === c.charCodeAt(0));
  if (tag(0, "RIFF") && tag(8, "WEBP")) {
    if (tag(12, "VP8X")) return ok(1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)), 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)));
    if (tag(12, "VP8L")) {
      const b = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
      return ok((b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1);
    }
    if (tag(12, "VP8 ")) return ok(dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff);
    return null;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(n, 2000)));
  if (/<svg\b/i.test(head)) {
    const vb = head.match(/viewBox\s*=\s*["']\s*[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)/i);
    if (vb) return ok(Number(vb[1]), Number(vb[2]));
    const w = head.match(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i);
    const h = head.match(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i);
    if (w && h) return ok(Number(w[1]), Number(h[1]));
  }
  return null;
}
