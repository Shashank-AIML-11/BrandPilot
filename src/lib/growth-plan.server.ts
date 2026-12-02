/**
 * Brand Growth Plan. Server-only.
 *
 * As soon as a brand has a profile, the Brain assesses where the brand stands (new, emerging or established, and
 * its Brand Strength weak spots), then writes a growth plan: positioning, who to reach and a funnel (reach, trust,
 * consider, convert) with a 4-week campaign of themes and topics. The plan is stored in the backend and steers every
 * generation. Nobody approves it. It rebuilds when the profile changes and refreshes weekly from the latest results,
 * so the plan follows the brand as it grows. Facts come only from the Brand Profile; the plan decides emphasis.
 * Fails soft: without a plan, generation works as before.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { chatJSON, strategyChatOptions } from "@/lib/ai.server";
import { brandContext, SAFETY_RULES } from "@/lib/content.server";
import { knowledgeDigest, knowledgeStamp } from "@/lib/brand-knowledge.server";
import { computeStrength } from "@/lib/brand-strength.server";
import {
  assessmentFrom, assignStages, assignTopics, weekIndexFor, STAGES, STAGE_INFO,
  type Assessment, type SlotRef, type Stage, type WeekTopic,
} from "@/lib/growth-plan";

type Admin = SupabaseClient<any, any, any>;
type BrandLike = { id: string; user_id: string; updated_at?: string | null; business_name?: string | null; website?: string | null; [k: string]: unknown };

export interface GrowthPlan {
  positioning: string;
  audience: string;
  where_to_reach: string[];
  funnel: Array<{ stage: Stage; message: string }>;
  weeks: Array<{ theme: string; goal: string; topics: WeekTopic[] }>;
}

const SCHEMA = {
  type: "object",
  properties: {
    positioning: { type: "string" },
    audience: { type: "string" },
    where_to_reach: { type: "array", items: { type: "string" } },
    funnel: {
      type: "array",
      items: { type: "object", properties: { stage: { type: "string", enum: STAGES }, message: { type: "string" } }, required: ["stage", "message"], additionalProperties: false },
    },
    weeks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          theme: { type: "string" },
          goal: { type: "string" },
          topics: {
            type: "array",
            items: { type: "object", properties: { stage: { type: "string", enum: STAGES }, topic: { type: "string" } }, required: ["stage", "topic"], additionalProperties: false },
          },
        },
        required: ["theme", "goal", "topics"],
        additionalProperties: false,
      },
    },
  },
  required: ["positioning", "audience", "where_to_reach", "funnel", "weeks"],
  additionalProperties: false,
} as const;

const SYSTEM = `You are a senior growth marketer planning how ONE small business gets more customers through social content.
The Brand Profile is the only source of facts. Never invent products, prices, offers, events, webinars, giveaways, deadlines, statistics, customers or results.
You decide emphasis and order, not facts. Write clear English, specific to this brand and its ideal customer.
${SAFETY_RULES}`;

export async function assess(admin: Admin, userId: string, brand: BrandLike): Promise<Assessment> {
  const brandId = String(brand.id);
  const { historyDigest } = await import("@/lib/history-import.server");
  const history = await historyDigest(admin, brandId).catch(() => ({ text: "", total: 0 }));
  const [{ count }, strength, digest] = await Promise.all([
    admin.from("content_items").select("id", { count: "exact", head: true }).eq("brand_id", brandId).eq("status", "posted"),
    computeStrength(admin, userId, brandId).catch(() => null),
    knowledgeDigest(admin as never, brandId).catch(() => ""),
  ]);
  const byKey = (k: string) => strength?.components.find((c) => c.key === k)?.value ?? 0;
  const a = assessmentFrom({
    postedTotal: (count ?? 0) + history.total,
    hasDocuments: String(digest ?? "").trim().length > 40,
    hasWebsite: String(brand.website ?? "").trim().length > 3,
    strength: strength ? { profile: byKey("profile"), consistency: byKey("consistency"), reach: byKey("reach"), engagement: byKey("engagement"), customers: byKey("customers") } : null,
    score: strength?.score ?? null,
  });
  return { ...a, assessedOn: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) } as Assessment;
}

function prompt(brand: BrandLike, a: Assessment, knowledge: string, results: string): string {
  const mix = STAGES.map((s) => `${STAGE_INFO[s].label} ${a.mix[s]}%`).join(", ");
  return `${brandContext(brand as never)}${knowledge}${results}

ASSESSMENT (measured by LOVIZA): ${a.stageNote}
Brand Strength now: ${a.score ?? "not measured yet"}/100. Weak spots: ${a.weakSpots.join("; ") || "none flagged"}. Focus: ${a.focus.join("; ") || "balanced growth"}.
Target funnel mix of content: ${mix}.

Write the growth plan as JSON.
- positioning: ONE sentence: what the brand is, who it is for and why choose it, using only the profile's own words and facts.
- audience: the ideal customer in one or two sentences (who, what they struggle with, what they want).
- where_to_reach: 2 to 4 specific places or formats to reach them (platforms and content formats from this list only: Instagram Reels, Instagram posts, LinkedIn posts, carousels, Facebook posts, YouTube Shorts, blog, Pinterest, X).
- funnel: exactly four entries, stages reach, trust, consider, convert. For each, the one message the brand wants that stage of content to land.
  reach = ${STAGE_INFO.reach.job}
  trust = ${STAGE_INFO.trust.job}
  consider = ${STAGE_INFO.consider.job}
  convert = ${STAGE_INFO.convert.job}
- weeks: exactly 4 weeks. Each has a theme, a goal in plain words (what should change for the business that week), and 14 topics. Spread the topics across the stages in line with the funnel mix, and make each week build on the one before (week 1 foundation, later weeks deeper and closer to enquiries). A topic is one concrete post idea, such as a question the customer asks, a mistake to avoid, a how-to, a comparison, a myth, or a proof point FROM THE PROFILE. Convert topics may use only offers and facts that are in the profile.
Never invent events, live sessions, giveaways, deadlines, numbers or customer stories.`;
}

function valid(p: Partial<GrowthPlan> | null | undefined): p is GrowthPlan {
  return !!p && typeof p.positioning === "string" && Array.isArray(p.weeks) && p.weeks.length > 0 && p.weeks.every((w) => Array.isArray(w.topics));
}

export async function ensureGrowthPlan(admin: Admin, brand: BrandLike): Promise<{ plan: GrowthPlan; assessment: Assessment; builtOn: string } | null> {
  try {
    if (!brand?.id || !brand.business_name) return null;
    await (await import("@/lib/spend-guard.server")).setSpendContext(brand.id, (brand as { user_id?: string | null }).user_id ?? null);
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const { data: stored } = await admin.from("brand_growth_plans").select("plan, assessment, source_updated_at, built_on").eq("brand_id", brand.id).maybeSingle();
    const row = stored as { plan?: Partial<GrowthPlan>; assessment?: Assessment; source_updated_at?: string | null; built_on?: string } | null;
    const stamp = brand.updated_at ?? null;
    const age = row?.built_on ? Math.floor((Date.parse(today) - Date.parse(row.built_on)) / 86_400_000) : 999;
    const profileChanged = !!stamp && !!row?.source_updated_at && new Date(row.source_updated_at).getTime() < new Date(stamp).getTime();
    // Brands that connected a channel before joining: bring in their last 90 days once, before the first plan is written.
    try { const { importIfNeeded } = await import("@/lib/history-import.server"); await importIfNeeded(admin, brand.user_id, brand.id); } catch (e) { console.error("[growth] history import skipped", e); }
    if (valid(row?.plan) && row?.assessment && age < 7 && !profileChanged) {
      // The plan holds for a week, but the assessment (stage, weak spots, funnel mix) is recomputed every day from the latest numbers.
      if (row.assessment.assessedOn === today) return { plan: row.plan, assessment: row.assessment, builtOn: row.built_on ?? today };
      const fresh = await assess(admin, brand.user_id, brand);
      await admin.from("brand_growth_plans").update({ assessment: fresh, updated_at: new Date().toISOString() }).eq("brand_id", brand.id);
      return { plan: row.plan, assessment: fresh, builtOn: row.built_on ?? today };
    }

    const a = await assess(admin, brand.user_id, brand);
    const knowledge = await knowledgeDigest(admin as never, brand.id).catch(() => "");
    const { data: strat } = await admin.from("content_strategies").select("*").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(1);
    const { historyDigest } = await import("@/lib/history-import.server");
    const past = await historyDigest(admin, brand.id).catch(() => ({ text: "", total: 0 }));
    const { competitorBrief } = await import("@/lib/competitor-intel.server");
    const compete = await competitorBrief(brand);
    const { data: leadRows } = await admin.from("brand_leads").select("status, source, value_inr").eq("brand_id", brand.id).gte("created_at", new Date(Date.now() - 90 * 86_400_000).toISOString());
    const L = (leadRows ?? []) as Array<{ status: string; source: string; value_inr: number | null }>;
    const sales = L.length ? `\nENQUIRIES AND SALES LOGGED BY THE OWNER (last 90 days): ${L.length} enquiries, ${L.filter((l) => l.status === "won").length} won, ₹${L.filter((l) => l.status === "won").reduce((a, l) => a + Number(l.value_inr ?? 0), 0)} won. Sources: ${[...new Set(L.map((l) => l.source))].join(", ")}.\n` : "";
    const latest = (strat as Array<Record<string, unknown>> | null)?.[0];
    const results = past.text + compete + sales + (latest ? `\nLatest measured findings for this brand: ${JSON.stringify(latest).slice(0, 1500)}\n` : "");
    const raw = await chatJSON<Partial<GrowthPlan>>(SYSTEM, prompt(brand, a, knowledge, results), SCHEMA as never, strategyChatOptions());
    if (!valid(raw)) throw new Error("the growth plan came back without weeks");
    const { error } = await admin.from("brand_growth_plans").upsert(
      { brand_id: brand.id, user_id: brand.user_id, assessment: a, plan: raw, source_updated_at: stamp ?? new Date().toISOString(), built_on: today, updated_at: new Date().toISOString() },
      { onConflict: "brand_id" },
    );
    if (error) console.error("[growth] could not save the plan", error.message);
    void knowledgeStamp;
    return { plan: raw, assessment: a, builtOn: today };
  } catch (error) {
    console.error("[growth] plan unavailable, continuing without it", error instanceof Error ? error.message : error);
    return null;
  }
}

function picksFor(g: { plan: GrowthPlan; assessment: Assessment; builtOn: string }, slots: SlotRef[]) {
  const week = g.plan.weeks[weekIndexFor(g.builtOn, [...slots].sort((x, y) => x.date.localeCompare(y.date))[0]!.date, g.plan.weeks.length)]!;
  const stages = assignStages(slots, g.assessment.mix);
  return { week, picks: assignTopics(slots, stages, week.topics) };
}

/** Records each piece's funnel stage and topic on its stored style, so the admin tab can show the real mix. */
export function annotateStyles(styles: Map<string, any> | null, g: { plan: GrowthPlan; assessment: Assessment; builtOn: string } | null, slots: SlotRef[]): void {
  if (!styles || !g || !slots.length) return;
  for (const p of picksFor(g, slots).picks) {
    const key = `${p.slot.date}|${p.slot.type}|${p.slot.index}`;
    const meta = styles.get(key);
    if (meta && typeof meta === "object") styles.set(key, { ...meta, growth_stage: p.stage, growth_topic: p.topic ?? undefined });
  }
}

/** Prompt block: the brand's positioning, this week's theme and goal, and a stage + topic for every slot. */
export function growthContext(g: { plan: GrowthPlan; assessment: Assessment; builtOn: string } | null, slots: SlotRef[]): string {
  if (!g || !slots.length) return "";
  const { plan, assessment: a } = g;
  const { week, picks } = picksFor(g, slots);
  const lines = picks.map((p) => `- ${p.slot.date} ${p.slot.type} #${p.slot.index + 1}: ${STAGE_INFO[p.stage].label}${p.topic ? ` | topic: ${p.topic}` : ""} | next step: ${STAGE_INFO[p.stage].cta}`);
  return `

=== GROWTH PLAN (this brand's marketing strategy; follow it) ===
Positioning: ${plan.positioning}
Ideal customer: ${plan.audience}
This week's theme: ${week.theme}. Goal: ${week.goal}.
Funnel messages: ${plan.funnel.map((f) => `${STAGE_INFO[f.stage]?.label ?? f.stage}: ${f.message}`).join(" / ")}
Where the brand stands: ${a.stageNote}${a.weakSpots.length ? ` Weak spots to fix: ${a.weakSpots.join(", ")}.` : ""}
Each piece below has a funnel stage and a topic. Write the piece for that stage and about that topic, and use that stage's kind of next step. Topics are ideas only: every fact, offer and number must still come from the Brand Profile, and the topic may be adapted to fit the brand's real products.
${lines.join("\n")}
=== END GROWTH PLAN ===`;
}
