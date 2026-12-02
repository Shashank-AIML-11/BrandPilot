import { createFileRoute } from "@tanstack/react-router";

// Daily: stores every brand's Brand Strength snapshot and refreshes the anonymous industry patterns.
// Same auth as the other hooks: "Authorization: Bearer <CRON_SECRET>".
async function run(request: Request) {
  const { isCronRequest } = await import("@/lib/cron-auth.server");
  if (!isCronRequest(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as never as import("@supabase/supabase-js").SupabaseClient;
    const { ensureTodaySnapshot } = await import("@/lib/brand-strength.server");
    const { data: brands } = await admin.from("brand_profiles").select("id, user_id").limit(2000);
    let snapshots = 0;
    let failed = 0;
    for (const b of (brands ?? []) as Array<{ id: string; user_id: string }>) {
      try {
        await ensureTodaySnapshot(admin, b.user_id, b.id);
        snapshots += 1;
      } catch (e) {
        failed += 1;
        console.error("[brand-strength]", e);
      }
    }
    // Daily growth step: top up the last 7 days of every connected channel, then recompute each brand's assessment.
    let grown = 0;
    try {
      const { importHistory } = await import("@/lib/history-import.server");
      const { ensureGrowthPlan } = await import("@/lib/growth-plan.server");
      const { data: planned } = await admin.from("brand_growth_plans").select("brand_id, user_id").limit(2000);
      for (const p of (planned ?? []) as Array<{ brand_id: string; user_id: string }>) {
        try {
          await importHistory(admin, p.user_id, p.brand_id, { days: 7 });
          const { data: b } = await admin.from("brand_profiles").select("*").eq("id", p.brand_id).maybeSingle();
          if (b) await ensureGrowthPlan(admin, b as never);
          grown += 1;
        } catch (e) {
          console.error("[daily-growth]", e);
        }
      }
    } catch (e) {
      console.error("[daily-growth]", e);
    }
    const { refreshIndustryPatterns } = await import("@/lib/industry-learning.server");
    const patterns = await refreshIndustryPatterns(admin);
    return Response.json({ success: true, snapshots, failed, grown, ...patterns });
  } catch (error) {
    console.error("[brand-strength]", error);
    return Response.json({ success: false, error: error instanceof Error ? error.message : "failed" }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/public/hooks/brand-strength")({
  server: { handlers: { GET: ({ request }) => run(request), POST: ({ request }) => run(request) } },
});
