import { timingSafeEqual } from "node:crypto";

/**
 * True only when the request carries `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends).
 * The Supabase public (anon) key is NOT accepted: it ships inside every browser bundle, so anyone
 * could use it to start paid work (video rendering, AI calls) on demand.
 */
export function isCronRequest(request: Request): boolean {
  const secret = process.env["CRON_SECRET"];
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
