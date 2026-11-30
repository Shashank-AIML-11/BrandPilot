/**
 * Summary of the editor's scores for the Admin quality view. Pure (no database, no server imports), so it is
 * safe to test. Each generated piece carries `style_meta.q = { score, fixed, dropped?, first? }` and, when a
 * claim could not be removed, `style_meta.claims_left`.
 */
export interface QualityRow {
  created_at: string;
  style_meta: unknown;
}

export interface QualityWeek {
  /** Monday of the week, YYYY-MM-DD (UTC). */
  weekStart: string;
  /** Pieces the editor scored. */
  scored: number;
  /** Average score out of 10, or null when nothing was scored. */
  avgScore: number | null;
  /** Share of scored pieces that were rewritten (0 to 100). */
  rewrittenPct: number;
  /** Rewrites dropped because the second score was lower. */
  dropped: number;
  /** Pieces still carrying a claim the checks could not remove. */
  claimsLeft: number;
  /** Share of scored pieces at or above the pass mark (0 to 100). */
  passPct: number;
}

export interface QualitySummary {
  weeks: QualityWeek[];
  total: QualityWeek;
}

export const QUALITY_PASS_MARK = 7;

function mondayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

function qOf(meta: unknown): { score?: number; fixed?: boolean; dropped?: boolean } | null {
  if (!meta || typeof meta !== "object") return null;
  const q = (meta as Record<string, unknown>)["q"];
  return q && typeof q === "object" ? (q as { score?: number; fixed?: boolean; dropped?: boolean }) : null;
}

function emptyWeek(weekStart: string): QualityWeek {
  return { weekStart, scored: 0, avgScore: null, rewrittenPct: 0, dropped: 0, claimsLeft: 0, passPct: 0 };
}

export function summarizeQuality(rows: QualityRow[]): QualitySummary {
  type Acc = { scored: number; sum: number; fixed: number; dropped: number; left: number; pass: number };
  const acc = new Map<string, Acc>();
  const blank = (): Acc => ({ scored: 0, sum: 0, fixed: 0, dropped: 0, left: 0, pass: 0 });
  const all = blank();
  for (const row of rows) {
    const week = mondayOf(row.created_at);
    if (!week) continue;
    const meta = (row.style_meta && typeof row.style_meta === "object" ? row.style_meta : {}) as Record<string, unknown>;
    const q = qOf(meta);
    const left = typeof meta["claims_left"] === "string" && meta["claims_left"] ? 1 : 0;
    const a = acc.get(week) ?? blank();
    for (const target of [a, all]) {
      target.left += left;
      if (q && typeof q.score === "number") {
        target.scored += 1;
        target.sum += q.score;
        if (q.fixed) target.fixed += 1;
        if (q.dropped) target.dropped += 1;
        if (q.score >= QUALITY_PASS_MARK) target.pass += 1;
      }
    }
    acc.set(week, a);
  }
  const toWeek = (weekStart: string, a: Acc): QualityWeek => ({
    ...emptyWeek(weekStart),
    scored: a.scored,
    avgScore: a.scored ? Math.round((a.sum / a.scored) * 10) / 10 : null,
    rewrittenPct: a.scored ? Math.round((a.fixed / a.scored) * 100) : 0,
    dropped: a.dropped,
    claimsLeft: a.left,
    passPct: a.scored ? Math.round((a.pass / a.scored) * 100) : 0,
  });
  const weeks = [...acc.entries()].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([w, a]) => toWeek(w, a));
  return { weeks, total: toWeek("all", all) };
}
