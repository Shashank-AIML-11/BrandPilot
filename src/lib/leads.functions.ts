import { createServerFn } from "@tanstack/react-start";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";

async function ownBrand(context: { userId: string }, brandId: string | null | undefined) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as never as import("@supabase/supabase-js").SupabaseClient;
  let id = brandId ?? null;
  if (!id) {
    const { data } = await admin.from("brand_profiles").select("id").eq("user_id", context.userId).order("created_at", { ascending: true }).limit(1).maybeSingle();
    id = (data as { id?: string } | null)?.id ?? null;
  }
  if (!id) return { admin, id: null as string | null };
  const { data: own } = await admin.from("brand_profiles").select("id").eq("id", id).eq("user_id", context.userId).maybeSingle();
  return { admin, id: own ? id : null };
}

const brandIn = z.object({ brandId: z.string().uuid().nullable().optional() });

/** The lead and sales log: leads that came from LOVIZA content, their stage and the money won. */
export const getLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => brandIn.parse(i ?? {}))
  .handler(async ({ data, context }) => {
    const { admin, id } = await ownBrand(context, data.brandId);
    if (!id) return { leads: [], won: 0, revenue: 0, open: 0 };
    const { data: rows } = await admin.from("brand_leads").select("id, source, status, value_inr, note, created_at").eq("brand_id", id).order("created_at", { ascending: false }).limit(100);
    const leads = (rows ?? []) as Array<{ id: string; source: string; status: string; value_inr: number | null; note: string | null; created_at: string }>;
    const won = leads.filter((l) => l.status === "won");
    return { leads, won: won.length, revenue: won.reduce((a, l) => a + Number(l.value_inr ?? 0), 0), open: leads.filter((l) => l.status === "new" || l.status === "contacted").length };
  });

export const addLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => brandIn.extend({ source: z.enum(["whatsapp", "website", "instagram", "facebook", "linkedin", "walk_in", "other"]), note: z.string().max(200).optional() }).parse(i))
  .handler(async ({ data, context }) => {
    const { admin, id } = await ownBrand(context, data.brandId);
    if (!id) throw new Error("No brand found");
    const { error } = await admin.from("brand_leads").insert({ brand_id: id, user_id: context.userId, source: data.source, note: data.note ?? null });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const updateLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid(), status: z.enum(["new", "contacted", "won", "lost"]), valueInr: z.number().min(0).max(100_000_000).nullable().optional() }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as never as import("@supabase/supabase-js").SupabaseClient;
    const { error } = await admin.from("brand_leads").update({ status: data.status, value_inr: data.status === "won" ? (data.valueInr ?? null) : null, updated_at: new Date().toISOString() }).eq("id", data.id).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
