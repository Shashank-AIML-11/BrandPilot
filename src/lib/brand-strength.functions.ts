import { createServerFn } from "@tanstack/react-start";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";

/** The Brand Strength dashboard: today's score, the daily history, the plain-words findings and the Brain's latest read. */
export const getBrandStrength = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid().nullable().optional(), refresh: z.boolean().optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as never as import("@supabase/supabase-js").SupabaseClient;
    let brandId = data.brandId ?? null;
    if (!brandId) {
      const { data: first } = await admin.from("brand_profiles").select("id").eq("user_id", context.userId).order("created_at", { ascending: true }).limit(1).maybeSingle();
      brandId = (first as { id?: string } | null)?.id ?? null;
    }
    if (!brandId) return { ok: false as const, reason: "no_brand" as const };
    const { data: own } = await admin.from("brand_profiles").select("id, business_name").eq("id", brandId).eq("user_id", context.userId).maybeSingle();
    if (!own) return { ok: false as const, reason: "no_brand" as const };

    const { ensureTodaySnapshot, loadInsightRows, plainInsights, computeStrength } = await import("@/lib/brand-strength.server");
    const snapshots = await ensureTodaySnapshot(admin, context.userId, brandId, data.refresh ? { refresh: true } : {});
    const current = await computeStrength(admin, context.userId, brandId);
    const insights = plainInsights(await loadInsightRows(admin, brandId));
    const { data: strat } = await admin.from("content_strategies").select("insights, week_start").eq("brand_id", brandId).order("week_start", { ascending: false }).limit(1).maybeSingle();
    const first = snapshots[0];
    const last = snapshots[snapshots.length - 1];
    const weekAgo = [...snapshots].reverse().find((s) => s.snapshot_date <= new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10));
    return {
      ok: true as const,
      brandName: (own as { business_name?: string }).business_name ?? "",
      score: current.score,
      components: current.components,
      facts: current.facts,
      baseline: first ? { score: first.score, date: first.snapshot_date } : null,
      weekAgo: weekAgo ? { score: weekAgo.score, date: weekAgo.snapshot_date } : null,
      history: snapshots.slice(-60).map((s) => ({ date: s.snapshot_date, score: s.score })),
      insights,
      brainRead: (strat as { insights?: string } | null)?.insights ?? null,
      lastDate: last?.snapshot_date ?? null,
    };
  });
