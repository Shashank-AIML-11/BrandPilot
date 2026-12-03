import { loadBrand } from "@/lib/brand.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chatJSON, strategyChatOptions } from "@/lib/ai.server";
import { knowledgeDigest } from "@/lib/brand-knowledge.server";
import {
  brandContext,
  carouselsEnabled,
  SAFETY_RULES,
  type StrategyDirective,
} from "@/lib/content.server";

type AdminClient = SupabaseClient<Database>;

const USERS_PER_CYCLE = 3;

// Strict schema: the model must return exactly these two fields.
const STRATEGY_SCHEMA = {
  type: "object",
  properties: { insights: { type: "string" }, directives: { type: "string" } },
  required: ["insights", "directives"],
  additionalProperties: false,
} as const;

const STRATEGY_SYSTEM = `You are a senior performance-marketing strategist reviewing one brand's own weekly content analytics.
You only reason from the numbers and the brand profile you are given. Never invent data.
Be specific and operational: name the formats, hooks, channels, posting times and topics to double down on, and the ones to drop.
Evidence rules: fewer than 3 pieces of a format is never grounds to cut it, say "too early to judge". Quote rates as percentages, never fractions. Compare formats within the same channel. Never talk about budget or spend. Only mention content types and channels that appear in the data.
Answer with a single valid JSON object and nothing else.

${SAFETY_RULES}`;

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export interface Row {
  id?: string;
  /** Real taps on the post's tracked website / WhatsApp links (from link_clicks). */
  site_clicks?: number;
  wa_taps?: number;
  user_id: string;
  brand_id: string | null;
  scheduled_date: string;
  scheduled_time: string | null;
  type: string;
  title: string | null;
  status: string | null;
  platforms: string[] | null;
  impressions: number | null;
  clicks: number | null;
  engagements: number | null;
  /** Set only once a real measurement has been rolled up; null = never measured. */
  metrics_updated_at?: string | null;
  /** The pillar, hook style and poster template the Brand Brain chose for this piece. */
  style_meta?: { pillar?: string; hook?: string; template?: string; repeat?: boolean } | null;
}

/** Customers matter more than reach: a WhatsApp tap (an enquiry) is worth far more than a like or a view. */
const SITE_VISIT_WEIGHT = 8;
const WHATSAPP_TAP_WEIGHT = 25;
export function score(r: Row) {
  return (r.impressions ?? 0) + (r.clicks ?? 0) * 5 + (r.engagements ?? 0) * 3 + (r.site_clicks ?? 0) * SITE_VISIT_WEIGHT + (r.wa_taps ?? 0) * WHATSAPP_TAP_WEIGHT;
}

/** Adds the real tracked-link taps (website visits and WhatsApp enquiries) to each post. */
export async function attachOutcomes<T extends Row>(admin: AdminClient, rows: T[]): Promise<T[]> {
  const ids = rows.map((r) => r.id).filter((x): x is string => Boolean(x));
  if (!ids.length) return rows;
  const site = new Map<string, number>();
  const wa = new Map<string, number>();
  try {
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error } = await (admin as unknown as import("@supabase/supabase-js").SupabaseClient)
        .from("link_clicks")
        .select("item_id, kind")
        .in("item_id", ids.slice(i, i + 150));
      if (error) throw error;
      for (const c of (data ?? []) as Array<{ item_id: string; kind: string }>) {
        const m = c.kind === "whatsapp" ? wa : site;
        m.set(c.item_id, (m.get(c.item_id) ?? 0) + 1);
      }
    }
  } catch (error) {
    console.error("[strategy] could not read link taps", error);
    return rows;
  }
  return rows.map((r) => ({ ...r, site_clicks: site.get(r.id ?? "") ?? 0, wa_taps: wa.get(r.id ?? "") ?? 0 }));
}

/**
 * Only posts that were really measured count as evidence. content_items.impressions
 * defaults to 0, so an unmeasured or unmeasurable post would otherwise look like a flop.
 */
export function measuredRows<T extends Row>(rows: T[]): T[] {
  // Repeat posts (the same card posted again) are not new evidence: counting them would double-count one card.
  return rows.filter((r) => !!r.metrics_updated_at && !r.style_meta?.repeat);
}

function intEnv(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** How much measured data a brand needs before the Brand Brain changes strategy on it. */
export function learningThresholds() {
  return { minPieces: intEnv("LEARN_MIN_PIECES", 6), minImpressions: intEnv("LEARN_MIN_IMPRESSIONS", 300) };
}

/** Early on, a brand has few posts and few views: too thin to change strategy on. */
export function assessSignal(rows: Row[]): {
  enough: boolean;
  pieces: number;
  impressions: number;
  reason?: string;
} {
  const { minPieces, minImpressions } = learningThresholds();
  const measured = measuredRows(rows);
  const impressions = measured.reduce((sum, r) => sum + (r.impressions ?? 0), 0);
  if (measured.length < minPieces) {
    return {
      enough: false,
      pieces: measured.length,
      impressions,
      reason: `only ${measured.length} measured posts (need ${minPieces})`,
    };
  }
  if (impressions < minImpressions) {
    return {
      enough: false,
      pieces: measured.length,
      impressions,
      reason: `only ${impressions} impressions (need ${minImpressions})`,
    };
  }
  return { enough: true, pieces: measured.length, impressions };
}

/** Plain-words warning added to the prompt while the sample is still small. */
function sampleNote(pieces: number): string {
  if (pieces >= 20) return "";
  return `\nSample size: only ${pieces} measured posts. Differences between formats, channels and times are weak evidence at this size. Keep what is working, change at most two things, and say "too early to judge" where the data cannot support a conclusion.`;
}

/**
 * Strategy call: a stronger model than the content-writing one. If that model is
 * unavailable or rate limited, fall back to the default model rather than skipping learning.
 */
async function strategyJSON(system: string, prompt: string) {
  type Out = { insights?: string; directives?: string };
  try {
    return await chatJSON<Out>(
      system,
      prompt,
      STRATEGY_SCHEMA as unknown as Record<string, unknown>,
      strategyChatOptions(),
    );
  } catch (error) {
    console.error("[strategy] stronger model failed, using the default model", error);
    return await chatJSON<Out>(system, prompt, STRATEGY_SCHEMA as unknown as Record<string, unknown>);
  }
}

type Totals = { pieces: number; impressions: number; clicks: number; engagements: number; site_visits: number; whatsapp_taps: number };
const emptyTotals = (): Totals => ({ pieces: 0, impressions: 0, clicks: 0, engagements: 0, site_visits: 0, whatsapp_taps: 0 });

/** Engagement rate (engagements per impression) as a fraction, 4 decimals. */
const rateOf = (t: Pick<Totals, "impressions" | "engagements">) => (t.impressions ? +(t.engagements / t.impressions).toFixed(4) : 0);

export function summarise(rows: Row[]) {
  const totals = rows.reduce(
    (a, r) => ({
      pieces: a.pieces + 1,
      impressions: a.impressions + (r.impressions ?? 0),
      clicks: a.clicks + (r.clicks ?? 0),
      engagements: a.engagements + (r.engagements ?? 0),
      site_visits: a.site_visits + (r.site_clicks ?? 0),
      whatsapp_taps: a.whatsapp_taps + (r.wa_taps ?? 0),
    }),
    emptyTotals(),
  );

  const group = (keyOf: (r: Row) => string[]) => {
    const map: Record<string, Totals> = {};
    rows.forEach((r) =>
      keyOf(r).forEach((k) => {
        const t = (map[k] ??= emptyTotals());
        t.pieces += 1;
        t.impressions += r.impressions ?? 0;
        t.clicks += r.clicks ?? 0;
        t.engagements += r.engagements ?? 0;
        t.site_visits += r.site_clicks ?? 0;
        t.whatsapp_taps += r.wa_taps ?? 0;
      }),
    );
    // add the rate and the per-piece reach so the model compares like with like
    return Object.fromEntries(
      Object.entries(map).map(([k, t]) => [
        k,
        { ...t, engagement_rate: rateOf(t), avg_impressions: t.pieces ? Math.round(t.impressions / t.pieces) : 0 },
      ]),
    );
  };

  const styled = (pick: (m: NonNullable<Row["style_meta"]>) => string | undefined) => (r: Row) => {
    const v = r.style_meta ? pick(r.style_meta) : undefined;
    return v ? [v] : [];
  };

  const ranked = [...rows].sort((a, b) => score(b) - score(a));
  const brief = (r: Row) => ({
    title: r.title ?? "",
    type: r.type,
    time: r.scheduled_time,
    pillar: r.style_meta?.pillar ?? "",
    hook: r.style_meta?.hook ?? "",
    impressions: r.impressions ?? 0,
    clicks: r.clicks ?? 0,
    engagements: r.engagements ?? 0,
    site_visits: r.site_clicks ?? 0,
    whatsapp_taps: r.wa_taps ?? 0,
  });

  return {
    data_quality: { measured_posts: rows.length, enough_for_conclusions: rows.length >= 20 },
    totals,
    ctr: totals.impressions ? +(totals.clicks / totals.impressions).toFixed(4) : 0,
    engagement_rate: rateOf(totals),
    by_type: group((r) => [r.type]),
    by_platform: group((r) => r.platforms ?? []),
    by_hour: group((r) => [(r.scheduled_time ?? "00:00").slice(0, 2) + ":00"]),
    by_pillar: group(styled((m) => m.pillar)),
    by_hook: group(styled((m) => m.hook)),
    by_template: group(styled((m) => m.template)),
    top_performers: ranked.slice(0, 5).map(brief),
    worst_performers: ranked.slice(-5).reverse().map(brief),
  };
}

/** How reach and engagement moved against the period before, from measured posts only. */
export function trendOf(current: Row[], previous: Row[]) {
  const prev = measuredRows(previous);
  if (!prev.length) return null;
  const sum = (rows: Row[]): Totals =>
    rows.reduce((a, r) => ({ ...a, pieces: a.pieces + 1, impressions: a.impressions + (r.impressions ?? 0), clicks: a.clicks + (r.clicks ?? 0), engagements: a.engagements + (r.engagements ?? 0) }), emptyTotals());
  const now = sum(measuredRows(current));
  const before = sum(prev);
  const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
  const avgNow = now.pieces ? now.impressions / now.pieces : 0;
  const avgBefore = before.pieces ? before.impressions / before.pieces : 0;
  return {
    previous_period: { pieces: before.pieces, impressions: before.impressions, engagement_rate: rateOf(before) },
    change_percent: {
      avg_impressions_per_post: pct(avgNow, avgBefore),
      engagement_rate: pct(rateOf(now), rateOf(before)),
    },
  };
}

/**
 * Weekly learning loop: reads last week's real performance for each brand, asks the
 * model what to change, stores the strategy, and re-queues every upcoming (unposted)
 * day of the current month so the rest of the month is rebuilt against the new plan.
 */
export async function processStrategyQueue(admin: AdminClient) {
  const today = new Date();
  const weekEnd = addDays(today, -1);
  const weekStart = addDays(weekEnd, -6);

  const { data: rowsData, error } = await admin
    .from("content_items")
    .select(
      "user_id, brand_id, scheduled_date, scheduled_time, type, title, status, platforms, impressions, clicks, engagements, metrics_updated_at, style_meta",
    )
    .gte("scheduled_date", iso(weekStart))
    .lte("scheduled_date", iso(weekEnd));
  if (error) throw new Error(error.message);

  const rows = (rowsData ?? []) as unknown as Row[];
  if (!rows.length) return { reviewed: 0 };

  const byUser: Record<string, Row[]> = {};
  rows.forEach((r) => {
    // One review per brand, not per account.
    (byUser[`${r.user_id}|${r.brand_id ?? ""}`] ??= []).push(r);
  });

  const { data: existing } = await admin
    .from("content_strategies")
    .select("user_id, brand_id")
    .eq("week_start", iso(weekStart));
  const done = new Set((existing ?? []).map((r) => `${r.user_id}|${r.brand_id ?? ""}`));

  const candidates = Object.entries(byUser)
    .filter(([key, list]) => !done.has(key) && assessSignal(list).enough)
    .slice(0, USERS_PER_CYCLE);

  let reviewed = 0;

  for (const [key, list] of candidates) {
    const [userId = "", brandKey = ""] = key.split("|");
    const brandId = brandKey || null;
    try {
      const brand = await loadBrand(admin, userId, brandId);
      if (!brand || !brand.business_name) continue;

      const evidence = measuredRows(list);
      const metrics = summarise(evidence);
      const analysis = await strategyJSON(
        STRATEGY_SYSTEM,
        `${brandContext(brand as never)}

Here is the measured performance of this brand's content for ${iso(weekStart)} to ${iso(weekEnd)} (JSON):
${JSON.stringify(metrics)}${sampleNote(evidence.length)}

Analyse reach (impressions), user adoption (clicks) and engagement. Then decide how next week's content must change.

Return JSON shaped exactly as:
{
  "insights": "3-5 sentences of concrete findings: which content types, channels, posting times, topics and hook styles won or lost, with the numbers that prove it.",
  "directives": "A single operational brief (max 200 words) written as instructions to the content generator: the exact formats to increase, formats to cut, channels to prioritise, best posting time windows, hook and topic angles to repeat, and what to stop doing."
}`,
      );

      const insights = (analysis.insights ?? "").trim();
      const directives = (analysis.directives ?? "").trim();
      if (!insights && !directives) continue;

      // Rebuilding the rest of the month is opt-in (see below).
      const rebuildEnabled = process.env["STRATEGY_REBUILD_ENABLED"] === "true";
      const tomorrow = iso(addDays(today, 1));
      const monthEnd = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)));
      const { data: upcoming } = await admin
        .from("content_items")
        .select("scheduled_date")
        .eq("user_id", userId)
        .filter("brand_id", brandId ? "eq" : "is", brandId)
        .gte("scheduled_date", tomorrow)
        .lte("scheduled_date", monthEnd)
        .neq("status", "posted");
      const rebuildDates = rebuildEnabled
        ? [...new Set((upcoming ?? []).map((r) => r.scheduled_date))].sort()
        : [];

      await admin.from("content_strategies").insert({
        user_id: userId,
        brand_id: brand.id,
        week_start: iso(weekStart),
        week_end: iso(weekEnd),
        metrics: metrics as never,
        insights,
        directives,
        rebuilt_dates: rebuildDates,
      } as never);

      // Deleting and re-queueing upcoming days is destructive and bypasses the "4 generations
      // per 30 days" cap, so rebuildDates stays empty unless STRATEGY_REBUILD_ENABLED=true.
      if (rebuildDates.length) {
        const month = tomorrow.slice(0, 7);
        const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");
        const { distributeMonthlyContent, CONTENT_TYPES } = await import("@/lib/content.server");
        const entitlement = await getGenerationEntitlement(admin, userId);

        // Every format is on, except carousels unless CAROUSEL_ENABLED=true.
        const monthlyTotals = { ...entitlement.plan.monthlyContent };
        if (!carouselsEnabled() && CONTENT_TYPES.includes("carousel")) {
          (monthlyTotals as Record<string, number>)["carousel"] = 0;
        }

        await admin
          .from("content_generation_jobs")
          .delete()
          .eq("user_id", userId)
          .eq("brand_id", brand.id)
          .eq("month", month);
        await admin.from("content_generation_jobs").insert({
          user_id: userId,
          brand_id: brand.id,
          month,
          pending_dates: rebuildDates,
          days_total: rebuildDates.length,
          days_done: 0,
          status: "pending",
          content_plan: distributeMonthlyContent(rebuildDates, monthlyTotals),
        } as never);
      }

      reviewed += 1;
    } catch (err) {
      console.error("strategy review failed", err);
    }
  }

  return { reviewed };
}

/** Latest stored strategy for a user, used to steer every new generation. */
export async function latestStrategy(
  admin: AdminClient,
  userId: string,
  brandId?: string | null,
): Promise<StrategyDirective | null> {
  let query = admin
    .from("content_strategies")
    .select("week_start, week_end, insights, directives")
    .eq("user_id", userId);
  if (brandId) query = query.eq("brand_id", brandId);
  const { data } = await query
    .order("week_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data) return data as StrategyDirective;
  // No strategy yet (a new brand): the first-30-days plan, so the Brain learns quickly what brings customers.
  if (!brandId) return null;
  try {
    const { startupDirective } = await import("@/lib/industry-learning.server");
    return (await startupDirective(admin as never, brandId)) as StrategyDirective;
  } catch (error) {
    console.error("[strategy] start-up plan unavailable", error);
    return null;
  }
}

/**
 * Learning step that runs right before each automatic generation: reads the measured
 * results of this brand's posts from the last 14 days, writes a new strategy, and the
 * generator picks it up through latestStrategy(). It does not touch any existing content.
 */
export async function learnForBrand(
  admin: AdminClient,
  userId: string,
  brandId: string,
  todayIso: string,
): Promise<{ learned: boolean; reason?: string }> {
  const today = new Date(`${todayIso}T00:00:00Z`);
  const from = iso(addDays(today, -14));
  const to = iso(addDays(today, -1));

  const { data: existing } = await admin
    .from("content_strategies")
    .select("id")
    .eq("brand_id", brandId)
    .eq("week_start", from)
    .limit(1)
    .maybeSingle();
  if (existing) return { learned: false, reason: "already reviewed for this cycle" };

  const { data } = await admin
    .from("content_items")
    .select(
      "id, user_id, brand_id, scheduled_date, scheduled_time, type, title, caption, body, status, platforms, impressions, clicks, engagements, metrics_updated_at, style_meta",
    )
    .eq("user_id", userId)
    .eq("brand_id", brandId)
    .eq("status", "posted")
    .gte("scheduled_date", from)
    .lte("scheduled_date", to);
  type R = Row & { caption: string | null; body: string | null };
  const rows = await attachOutcomes(admin, measuredRows((data ?? []) as unknown as R[]));
  const signal = assessSignal(rows);
  if (!signal.enough) {
    // Too little real data to change strategy on: keep the previous strategy.
    return { learned: false, reason: `not enough data yet: ${signal.reason}` };
  }

  const brand = await loadBrand(admin, userId, brandId);
  if (!brand || !brand.business_name) return { learned: false, reason: "brand profile incomplete" };

  const metrics = summarise(rows);

  // The period before this one, to show whether reach and engagement are rising or falling.
  const { data: earlier } = await admin
    .from("content_items")
    .select("user_id, brand_id, scheduled_date, scheduled_time, type, title, status, platforms, impressions, clicks, engagements, metrics_updated_at")
    .eq("user_id", userId)
    .eq("brand_id", brandId)
    .eq("status", "posted")
    .gte("scheduled_date", iso(addDays(today, -28)))
    .lt("scheduled_date", from);
  const trend = trendOf(rows, (earlier ?? []) as unknown as Row[]);
  const knowledge = await knowledgeDigest(admin, brandId);

  const ranked = [...rows].sort((a, b) => score(b) - score(a));
  const opening = (r: R) =>
    ({ type: r.type, opening: (r.caption || r.body || r.title || "").split("\n")[0]?.slice(0, 140) ?? "" });
  const hooks = {
    best_openings: ranked.slice(0, 3).map(opening),
    weakest_openings: ranked.slice(-3).reverse().map(opening),
  };

  const { data: previous } = await admin
    .from("content_strategies")
    .select("directives")
    .eq("brand_id", brandId)
    .order("week_start", { ascending: false })
    .limit(1)
    .maybeSingle();

  const analysis = await strategyJSON(
    STRATEGY_SYSTEM,
    `${brandContext(brand as never)}${knowledge}

Measured performance of this brand's posted content from ${from} to ${to} (JSON):
${JSON.stringify({ ...metrics, ...hooks, ...(trend ? { trend_vs_previous_period: trend } : {}) })}${sampleNote(rows.length)}
${previous?.directives ? `\nThe previous strategy told the generator: ${previous.directives}\nSay whether it worked and what to change.` : ""}

The brand's real goal is CUSTOMERS and SALES, not applause. "whatsapp_taps" (people who tapped the WhatsApp link, i.e. enquiries) and "site_visits" (taps on the website link) are the outcomes that matter most; rank formats, hooks, pillars, channels and posting times by those first, and by reach and engagement second. Say plainly which post types brought enquiries and which only brought views. If no taps were recorded yet, say so and treat reach and engagement as the weaker signal.

Analyse reach (impressions), clicks and engagement. Use by_pillar, by_hook and by_template to say which content pillars, hook styles and poster templates won or lost, and use trend_vs_previous_period (when present) to say whether reach and engagement are rising or falling. If brand knowledge is given above, keep the brief aligned with the brand's own strategy documents and priorities, and position against the competitor notes without ever naming them. Decide how the NEXT 7 days of content must change to grow this brand's reach and virality.

Return JSON shaped exactly as:
{
  "insights": "3-5 sentences of concrete findings with the numbers that prove them.",
  "directives": "A single operational brief (max 200 words) written as instructions to the content generator: formats to increase, formats to cut, channels to prioritise, best posting windows (exact HH:MM India-time ranges), hook and topic angles to repeat, what to stop doing."
}`,
  );
  const insights = (analysis.insights ?? "").trim();
  const directives = (analysis.directives ?? "").trim();
  if (!insights && !directives) return { learned: false, reason: "model returned nothing" };

  const { error } = await admin.from("content_strategies").insert({
    user_id: userId,
    brand_id: brandId,
    week_start: from,
    week_end: to,
    metrics: metrics as never,
    insights,
    directives,
    rebuilt_dates: [],
  } as never);
  if (error) throw new Error(error.message);
  return { learned: true };
}
