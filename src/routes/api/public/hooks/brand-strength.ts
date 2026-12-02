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
    const { refreshIndustryPatterns } = await import("@/lib/industry-learning.server");
    const patterns = await refreshIndustryPatterns(admin);
    return Response.json({ success: true, snapshots, failed, ...patterns });
  } catch (error) {
    console.error("[brand-strength]", error);
    return Response.json({ success: false, error: error instanceof Error ? error.message : "failed" }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/public/hooks/brand-strength")({
  server: { handlers: { GET: ({ request }) => run(request), POST: ({ request }) => run(request) } },
});
