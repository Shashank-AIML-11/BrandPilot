/**
 * Brand Strength: one 0-100 score per brand, measured from real numbers, stored once a day so growth can be tracked.
 * The first snapshot is the baseline. Server-only.
 *
 *   Profile ready        10   how complete the Brand Profile is
 *   Posting consistency  20   posts published in the last 14 days
 *   Reach                20   impressions in the last 14 days (log scale)
 *   Engagement           15   engagements per impression
 *   Customers reached    35   WhatsApp taps, website visits and platform link clicks (the outcome that pays)
 */
import type { SupabaseClient } from "@supabase/supabase-js";

type Admin = SupabaseClient<any, any, any>;

export interface StrengthComponent {
  key: "profile" | "consistency" | "reach" | "engagement" | "customers";
  label: string;
  weight: number;
  value: number; // 0-100
  detail: string;
}
export interface StrengthResult {
  score: number;
  components: StrengthComponent[];
  facts: { posts: number; impressions: number; engagements: number; whatsappTaps: number; siteVisits: number; platformClicks: number };
}

const IST_MS = 5.5 * 3600 * 1000;
export const istDate = (d = new Date()) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const clamp = (n: number) => Math.max(0, Math.min(100, n));

const PROFILE_FIELDS = ["business_name", "description", "products_services", "icp", "tone", "website", "whatsapp_number", "industry", "logo_url", "brand_colors", "languages"];

export function profileCompleteness(brand: Record<string, unknown> | null): number {
  if (!brand) return 0;
  const filled = PROFILE_FIELDS.filter((k) => {
    const v = brand[k];
    if (v && typeof v === "object") return Object.keys(v as object).length > 0;
    return String(v ?? "").trim().length > 1;
  }).length;
  return Math.round((filled / PROFILE_FIELDS.length) * 100);
}

/** Pure scoring from the raw counts (testable). */
export function scoreFrom(input: { profile: number; posts14: number; impressions: number; engagements: number; whatsappTaps: number; siteVisits: number; platformClicks: number }): StrengthResult {
  const consistency = clamp((input.posts14 / 10) * 100);
  const reach = clamp((100 * Math.log10(1 + input.impressions)) / Math.log10(1 + 5000));
  const rate = input.impressions > 0 ? input.engagements / input.impressions : 0;
  const engagement = clamp((rate / 0.05) * 100);
  const weighted = input.whatsappTaps * 3 + input.siteVisits + input.platformClicks * 0.5;
  const customers = clamp((weighted / 60) * 100);
  const components: StrengthComponent[] = [
    { key: "profile", label: "Profile ready", weight: 10, value: input.profile, detail: `${input.profile}% of the Brand Profile is filled in` },
    { key: "consistency", label: "Posting consistency", weight: 20, value: Math.round(consistency), detail: `${input.posts14} posts published in the last 14 days (10 is full marks)` },
    { key: "reach", label: "Reach", weight: 20, value: Math.round(reach), detail: `${input.impressions.toLocaleString("en-IN")} views in the last 14 days` },
    { key: "engagement", label: "Engagement", weight: 15, value: Math.round(engagement), detail: input.impressions ? `${(rate * 100).toFixed(1)}% of views engaged (5% is full marks)` : "No measured views yet" },
    { key: "customers", label: "Customers reached", weight: 35, value: Math.round(customers), detail: `${input.whatsappTaps} WhatsApp taps, ${input.siteVisits} website visits, ${input.platformClicks} link clicks on the platforms` },
  ];
  const score = Math.round(components.reduce((a, c) => a + (c.value * c.weight) / 100, 0));
  return {
    score,
    components,
    facts: { posts: input.posts14, impressions: input.impressions, engagements: input.engagements, whatsappTaps: input.whatsappTaps, siteVisits: input.siteVisits, platformClicks: input.platformClicks },
  };
}

export async function computeStrength(admin: Admin, userId: string, brandId: string): Promise<StrengthResult> {
  const since = istDate(new Date(Date.now() - 14 * 86_400_000));
  const { data: brand } = await admin.from("brand_profiles").select("*").eq("id", brandId).maybeSingle();
  const { data: items } = await admin
    .from("content_items")
    .select("id, impressions, clicks, engagements, metrics_updated_at")
    .eq("brand_id", brandId)
    .eq("status", "posted")
    .gte("scheduled_date", since);
  const rows = (items ?? []) as Array<{ id: string; impressions: number | null; clicks: number | null; engagements: number | null; metrics_updated_at: string | null }>;
  const measured = rows.filter((r) => r.metrics_updated_at);
  let whatsappTaps = 0;
  let siteVisits = 0;
  const { data: taps } = await admin
    .from("link_clicks")
    .select("kind")
    .eq("brand_id", brandId)
    .gte("created_at", new Date(Date.now() - 14 * 86_400_000).toISOString());
  for (const t of (taps ?? []) as Array<{ kind: string }>) {
    if (t.kind === "whatsapp") whatsappTaps += 1;
    else siteVisits += 1;
  }
  return scoreFrom({
    profile: profileCompleteness(brand as Record<string, unknown> | null),
    posts14: rows.length,
    impressions: measured.reduce((a, r) => a + (r.impressions ?? 0), 0),
    engagements: measured.reduce((a, r) => a + (r.engagements ?? 0), 0),
    whatsappTaps,
    siteVisits,
    platformClicks: measured.reduce((a, r) => a + (r.clicks ?? 0), 0),
  });
}

/** Makes sure today's snapshot exists (the first one ever is the baseline). Returns the snapshots, oldest first. */
export async function ensureTodaySnapshot(admin: Admin, userId: string, brandId: string, opts: { refresh?: boolean } = {}) {
  const today = istDate();
  const { data: existing } = await admin
    .from("brand_strength_snapshots")
    .select("id, score, components, snapshot_date, is_baseline")
    .eq("brand_id", brandId)
    .order("snapshot_date", { ascending: true });
  let list = (existing ?? []) as Array<{ id: string; score: number; components: StrengthComponent[]; snapshot_date: string; is_baseline: boolean }>;
  const hasToday = list.some((s) => s.snapshot_date === today);
  if (!hasToday || opts.refresh) {
    const result = await computeStrength(admin, userId, brandId);
    const { error } = await admin.from("brand_strength_snapshots").upsert(
      { brand_id: brandId, user_id: userId, snapshot_date: today, score: result.score, components: result.components, is_baseline: list.length === 0 },
      { onConflict: "brand_id,snapshot_date" },
    );
    if (error) throw new Error(error.message);
    const { data } = await admin
      .from("brand_strength_snapshots")
      .select("id, score, components, snapshot_date, is_baseline")
      .eq("brand_id", brandId)
      .order("snapshot_date", { ascending: true });
    list = (data ?? []) as typeof list;
  }
  return list;
}

type InsightRow = { type: string; scheduled_time: string | null; style_meta: Record<string, unknown> | null; impressions: number | null; wa: number; site: number };

/** Plain-words findings, worked out from the brand's own posts (no model call, so every sentence is backed by numbers). */
export function plainInsights(rows: InsightRow[]): string[] {
  const out: string[] = [];
  const nice = (t: string) => t.replace(/_/g, " ");
  const outcomes = (r: InsightRow) => r.wa * 3 + r.site;
  const total = rows.reduce((a, r) => a + outcomes(r), 0);
  const wa = rows.reduce((a, r) => a + r.wa, 0);
  if (!rows.length) return ["Nothing has been published yet. Once your first posts go out, this page will show which ones bring customers."];
  if (total === 0) {
    out.push(`No WhatsApp taps or website visits recorded yet across ${rows.length} posts. They are counted automatically once posts go out with LOVIZA's tracked links.`);
    return out;
  }
  const byType = new Map<string, { n: number; o: number; wa: number }>();
  for (const r of rows) {
    const t = byType.get(r.type) ?? { n: 0, o: 0, wa: 0 };
    t.n += 1; t.o += outcomes(r); t.wa += r.wa;
    byType.set(r.type, t);
  }
  const ranked = [...byType.entries()].filter(([, v]) => v.n >= 1).sort((a, b) => b[1].o / b[1].n - a[1].o / a[1].n);
  const best = ranked[0];
  if (best) out.push(`Your ${nice(best[0])} posts bring the most customers: ${best[1].wa} WhatsApp ${best[1].wa === 1 ? "tap" : "taps"} from ${best[1].n} ${best[1].n === 1 ? "post" : "posts"}.`);
  const weak = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  if (weak && weak[1].n >= 2 && weak[1].o === 0) out.push(`${nice(weak[0])} posts got no taps from ${weak[1].n} posts. Try a clearer offer in the first line.`);
  const pres = rows.filter((r) => r.style_meta && (r.style_meta as Record<string, unknown>)["presenter"]);
  const other = rows.filter((r) => ["instagram_reel", "youtube_short", "tiktok_video"].includes(r.type) && !(r.style_meta && (r.style_meta as Record<string, unknown>)["presenter"]));
  if (pres.length && other.length) {
    const a = pres.reduce((x, r) => x + r.wa, 0) / pres.length;
    const b = other.reduce((x, r) => x + r.wa, 0) / other.length;
    if (a > 0 && b > 0) out.push(`Your reels with a presenter got ${(a / b).toFixed(1)}× the WhatsApp taps per post compared with your other reels.`);
    else if (a > 0 && b === 0) out.push(`Reels with a presenter brought WhatsApp taps; your other reels brought none yet.`);
    else if (b > 0 && a === 0) out.push(`Your other reels brought more WhatsApp taps than presenter reels so far.`);
  }
  const byHour = new Map<string, { n: number; o: number }>();
  for (const r of rows) {
    const h = Number.parseInt((r.scheduled_time ?? "").slice(0, 2), 10);
    if (!Number.isFinite(h)) continue;
    const b = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
    const v = byHour.get(b) ?? { n: 0, o: 0 };
    v.n += 1; v.o += outcomes(r);
    byHour.set(b, v);
  }
  const bh = [...byHour.entries()].sort((a, b) => b[1].o / b[1].n - a[1].o / a[1].n)[0];
  if (bh && byHour.size > 1 && bh[1].o > 0) out.push(`Posts published in the ${bh[0]} bring the most customers.`);
  if (wa > 0) out.push(`In total, ${wa} ${wa === 1 ? "person" : "people"} tapped to message you on WhatsApp from your posts.`);
  return out;
}

export async function loadInsightRows(admin: Admin, brandId: string, days = 30): Promise<InsightRow[]> {
  const since = istDate(new Date(Date.now() - days * 86_400_000));
  const { data } = await admin
    .from("content_items")
    .select("id, type, scheduled_time, style_meta, impressions")
    .eq("brand_id", brandId)
    .eq("status", "posted")
    .gte("scheduled_date", since);
  const items = (data ?? []) as Array<{ id: string; type: string; scheduled_time: string | null; style_meta: Record<string, unknown> | null; impressions: number | null }>;
  const wa = new Map<string, number>();
  const site = new Map<string, number>();
  const ids = items.map((i) => i.id);
  for (let i = 0; i < ids.length; i += 150) {
    const { data: taps } = await admin.from("link_clicks").select("item_id, kind").in("item_id", ids.slice(i, i + 150));
    for (const t of (taps ?? []) as Array<{ item_id: string; kind: string }>) {
      const m = t.kind === "whatsapp" ? wa : site;
      m.set(t.item_id, (m.get(t.item_id) ?? 0) + 1);
    }
  }
  return items.map((i) => ({ type: i.type, scheduled_time: i.scheduled_time, style_meta: i.style_meta, impressions: i.impressions, wa: wa.get(i.id) ?? 0, site: site.get(i.id) ?? 0 }));
}
