/**
 * Industry learning and the first-30-days plan. Server-only.
 *
 *  - refreshIndustryPatterns(): once a day, rolls the measured results of all brands up into anonymous patterns per
 *    industry and content type (no brand ids, no text). A pattern is stored only when at least MIN_BRANDS different
 *    brands and MIN_PIECES posts back it.
 *  - startupDirective(): what a brand with no measured results yet is told to do, so the Brain learns fast:
 *    deliberately vary formats, hook styles and posting times, plus what already works for similar businesses.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { score, type Row } from "@/lib/strategy-queue.server";

type Admin = SupabaseClient<any, any, any>;

const MIN_BRANDS = 3;
const MIN_PIECES = 10;

export const industryKey = (industry: unknown): string => String(industry ?? "").toLowerCase().replace(/[^a-z0-9 &/-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export interface PatternInput {
  brandId: string;
  industry: string;
  type: string;
  hour: number | null;
  outcome: number;
}

/** Pure roll-up (testable): groups posts by industry and type and keeps only patterns backed by enough brands and posts. */
export function rollUp(posts: PatternInput[]) {
  const groups = new Map<string, { industry: string; type: string; brands: Set<string>; n: number; sum: number; hours: Map<number, { n: number; sum: number }> }>();
  for (const p of posts) {
    if (!p.industry) continue;
    const k = `${p.industry}|${p.type}`;
    const g = groups.get(k) ?? { industry: p.industry, type: p.type, brands: new Set<string>(), n: 0, sum: 0, hours: new Map() };
    g.brands.add(p.brandId);
    g.n += 1;
    g.sum += p.outcome;
    if (p.hour !== null) {
      const h = g.hours.get(p.hour) ?? { n: 0, sum: 0 };
      h.n += 1; h.sum += p.outcome;
      g.hours.set(p.hour, h);
    }
    groups.set(k, g);
  }
  return [...groups.values()]
    .filter((g) => g.brands.size >= MIN_BRANDS && g.n >= MIN_PIECES)
    .map((g) => {
      const bestHour = [...g.hours.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].sum / b[1].n - a[1].sum / a[1].n)[0]?.[0] ?? null;
      return { industry: g.industry, content_type: g.type, pieces: g.n, brands: g.brands.size, avg_outcome: +(g.sum / g.n).toFixed(2), best_hour: bestHour };
    });
}

export async function refreshIndustryPatterns(admin: Admin): Promise<{ patterns: number }> {
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const { data: brands } = await admin.from("brand_profiles").select("id, industry").limit(5000);
  const industries = new Map<string, string>();
  for (const b of (brands ?? []) as Array<{ id: string; industry: string | null }>) {
    const k = industryKey(b.industry);
    if (k) industries.set(b.id, k);
  }
  if (!industries.size) return { patterns: 0 };
  const { data: items } = await admin
    .from("content_items")
    .select("id, brand_id, type, scheduled_time, impressions, clicks, engagements, metrics_updated_at")
    .eq("status", "posted")
    .gte("scheduled_date", since)
    .not("metrics_updated_at", "is", null)
    .limit(20000);
  const rows = (items ?? []) as Array<Row & { id: string }>;
  const taps = new Map<string, { site: number; wa: number }>();
  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await admin.from("link_clicks").select("item_id, kind").in("item_id", ids.slice(i, i + 150));
    for (const t of (data ?? []) as Array<{ item_id: string; kind: string }>) {
      const v = taps.get(t.item_id) ?? { site: 0, wa: 0 };
      if (t.kind === "whatsapp") v.wa += 1; else v.site += 1;
      taps.set(t.item_id, v);
    }
  }
  const posts: PatternInput[] = rows.flatMap((r) => {
    const industry = industries.get(String(r.brand_id));
    if (!industry) return [];
    const t = taps.get(r.id);
    const h = Number.parseInt((r.scheduled_time ?? "").slice(0, 2), 10);
    return [{ brandId: String(r.brand_id), industry, type: r.type, hour: Number.isFinite(h) ? h : null, outcome: score({ ...r, site_clicks: t?.site ?? 0, wa_taps: t?.wa ?? 0 }) }];
  });
  const patterns = rollUp(posts);
  if (patterns.length) {
    const { error } = await admin.from("industry_patterns").upsert(patterns.map((p) => ({ ...p, updated_at: new Date().toISOString() })), { onConflict: "industry,content_type" });
    if (error) throw new Error(error.message);
  }
  return { patterns: patterns.length };
}

const LEARNING_PHASE = `FIRST 30 DAYS: LEARNING PHASE. There are no measured results for this brand yet, so every piece is a deliberate experiment that must teach us something.
- Use every format the plan allows; do not let one format dominate.
- Give each piece a DIFFERENT hook style (question, bold claim, short story, myth-bust, proof, offer, behind-the-scenes). Never repeat a hook style on the same channel in the same week.
- Spread the posting times across morning (08:00-11:00), afternoon (12:00-16:00) and evening (18:00-21:00) India time, so no time of day stays untested.
- Every piece ends with ONE clear action that sends the reader to WhatsApp or the website (these taps are how we measure what brings customers).
- Keep every topic tied to the brand's own positioning and offer, never generic tips.`;

export async function industryHint(admin: Admin, industry: unknown): Promise<string> {
  const key = industryKey(industry);
  if (!key) return "";
  try {
    const { data } = await admin.from("industry_patterns").select("content_type, pieces, brands, avg_outcome, best_hour").eq("industry", key).order("avg_outcome", { ascending: false }).limit(3);
    const rows = (data ?? []) as Array<{ content_type: string; pieces: number; brands: number; avg_outcome: number; best_hour: number | null }>;
    if (!rows.length) return "";
    const lines = rows.map((r) => `${r.content_type.replace(/_/g, " ")}${r.best_hour !== null ? ` (best around ${String(r.best_hour).padStart(2, "0")}:00)` : ""}`);
    return `\nWHAT WORKS FOR SIMILAR BUSINESSES (anonymous, from ${rows[0]!.brands}+ brands in this industry): the formats that bring the most customers are ${lines.join(", ")}. Use these as the starting bet, not as a rule.`;
  } catch {
    return "";
  }
}

/** The "strategy" given to a brand that has no measured results yet. */
export async function startupDirective(admin: Admin, brandId: string) {
  const { data } = await admin.from("brand_profiles").select("industry").eq("id", brandId).maybeSingle();
  const hint = await industryHint(admin, (data as { industry?: string | null } | null)?.industry);
  return {
    week_start: "startup",
    week_end: "startup",
    insights: "This brand is new to LOVIZA and has no measured results yet.",
    directives: `${LEARNING_PHASE}${hint}`,
  };
}
