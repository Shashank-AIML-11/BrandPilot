/**
 * Small per-instance rate limiter for public endpoints (visit beacon, tracked links, blog feed).
 * Keyed by caller IP + bucket name. Serverless instances each keep their own counts, so this stops
 * floods and scripts from one source without needing a shared store.
 */
const hits = new Map<string, { n: number; resetAt: number }>();
let lastSweep = 0;

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/** True when this caller has used up its allowance for the bucket in the current window. */
export function rateLimited(request: Request, bucket: string, max: number, windowMs = 60_000): boolean {
  const now = Date.now();
  if (now - lastSweep > 5 * 60_000) {
    lastSweep = now;
    for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  }
  const key = `${bucket}|${clientIp(request)}`;
  const cur = hits.get(key);
  if (!cur || cur.resetAt < now) {
    hits.set(key, { n: 1, resetAt: now + windowMs });
    return false;
  }
  cur.n += 1;
  return cur.n > max;
}
