/** Turns imported past posts into plain, number-backed findings (pure, no model call). */
export interface PastPost {
  channel: string;
  posted_at: string;
  text_excerpt: string | null;
  media_type: string | null;
  impressions: number | null;
  engagements: number | null;
}

export interface HistorySummary {
  total: number;
  measured: number;
  lines: string[];
}

const kind = (p: PastPost) => (p.media_type ?? "post").toLowerCase().replace(/_/g, " ");
const IST = 5.5 * 3600_000;

export function summariseHistory(rows: PastPost[]): HistorySummary {
  const measured = rows.filter((r) => r.impressions != null || r.engagements != null);
  const lines: string[] = [];
  if (measured.length < 5) return { total: rows.length, measured: measured.length, lines };
  const rate = (r: PastPost) => ((r.engagements ?? 0) / Math.max(1, r.impressions ?? 0)) || 0;
  const hasViews = measured.filter((r) => (r.impressions ?? 0) > 0);

  const groups = new Map<string, PastPost[]>();
  for (const r of measured) groups.set(`${r.channel} ${kind(r)}`, [...(groups.get(`${r.channel} ${kind(r)}`) ?? []), r]);
  const rank = [...groups.entries()]
    .filter(([, v]) => v.length >= 3)
    .map(([k, v]) => ({ k, n: v.length, eng: v.reduce((a, r) => a + (r.engagements ?? 0), 0) / v.length }))
    .sort((a, b) => b.eng - a.eng);
  if (rank.length >= 2) {
    const best = rank[0]!, worst = rank[rank.length - 1]!;
    lines.push(`By format (average engagements per post): best ${best.k} ${best.eng.toFixed(1)} (${best.n} posts), weakest ${worst.k} ${worst.eng.toFixed(1)} (${worst.n} posts).`);
  }
  const top = [...measured].sort((a, b) => (b.engagements ?? 0) - (a.engagements ?? 0)).slice(0, 3).filter((r) => (r.engagements ?? 0) > 0 && r.text_excerpt);
  if (top.length) lines.push(`Past posts that did best opened with: ${top.map((r) => `"${String(r.text_excerpt).replace(/\s+/g, " ").slice(0, 70)}" (${r.engagements} engagements)`).join("; ")}.`);
  const bottom = [...measured].sort((a, b) => (a.engagements ?? 0) - (b.engagements ?? 0)).slice(0, 2).filter((r) => r.text_excerpt);
  if (bottom.length >= 2 && top.length) lines.push(`Past posts that did worst opened with: ${bottom.map((r) => `"${String(r.text_excerpt).replace(/\s+/g, " ").slice(0, 70)}"`).join("; ")}.`);
  // best weekday and hour (India time), only with enough posts
  const byDay = new Map<number, number[]>();
  const byHour = new Map<number, number[]>();
  for (const r of hasViews) {
    const d = new Date(new Date(r.posted_at).getTime() + IST);
    byDay.set(d.getUTCDay(), [...(byDay.get(d.getUTCDay()) ?? []), rate(r)]);
    byHour.set(d.getUTCHours(), [...(byHour.get(d.getUTCHours()) ?? []), rate(r)]);
  }
  const pick = (m: Map<number, number[]>) => [...m.entries()].filter(([, v]) => v.length >= 3).map(([k, v]) => ({ k, r: v.reduce((a, x) => a + x, 0) / v.length })).sort((a, b) => b.r - a.r)[0];
  const dn = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const bd = pick(byDay);
  if (bd) lines.push(`Best weekday for engagement per view: ${dn[bd.k]}.`);
  const bh = pick(byHour);
  if (bh) lines.push(`Best posting hour (India time): ${bh.k}:00.`);
  const first = rows.map((r) => r.posted_at).sort()[0];
  const last = rows.map((r) => r.posted_at).sort().slice(-1)[0];
  if (first && last) lines.push(`${rows.length} posts between ${first.slice(0, 10)} and ${last.slice(0, 10)}, ${measured.length} with measured numbers.`);
  return { total: rows.length, measured: measured.length, lines };
}
