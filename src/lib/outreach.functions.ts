import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LEAD_STATUSES } from "@/lib/leads-score";

type Ctx = { supabase: { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => Promise<{ data: Array<{ role: string }> | null }> } } }; userId: string };

async function assertAdmin(context: unknown) {
  const { supabase, userId } = context as Ctx;
  const { data } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  const roles = (data ?? []).map((r) => r.role);
  if (!roles.includes("admin") && !roles.includes("root")) throw new Error("Forbidden");
  return userId;
}

export interface LeadRow {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  maps_url: string | null;
  rating: number | null;
  reviews: number | null;
  photos: number | null;
  score: number;
  reasons: string[];
  message: string;
  findings: string[];
  audited_at: string | null;
  status: (typeof LEAD_STATUSES)[number];
  note: string;
  search_query: string | null;
  messaged_at: string | null;
  created_at: string;
}

const COLS = "id,name,category,address,phone,website,maps_url,rating,reviews,photos,score,reasons,message,findings,audited_at,status,note,search_query,messaged_at,created_at";

export const searchLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({ query: z.string().trim().min(3).max(120), pages: z.number().int().min(1).max(3).default(1), hinglish: z.boolean().default(false) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    const userId = await assertAdmin(context);
    const { searchPlaces, writeMessages, scoreLead } = await import("@/lib/outreach.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);

    const found = await searchPlaces(data.query, data.pages);
    if (!found.length) return { found: 0, added: 0, existing: 0 };
    const ids = found.map((f) => f.place_id);
    const { data: have } = await db.from("outreach_leads").select("place_id").in("place_id", ids);
    const seen = new Set((have ?? []).map((r: { place_id: string }) => r.place_id));
    const fresh = found
      .filter((f) => !seen.has(f.place_id))
      .map((f) => ({ ...f, ...scoreLead({ rating: f.rating, reviews: f.reviews, photos: f.photos, website: f.website, phone: f.phone }) }))
      .sort((a, b) => b.score - a.score);
    const messages = await writeMessages(fresh, data.hinglish);
    if (fresh.length) {
      const rows = fresh.map((f, i) => ({ ...f, message: messages[i] ?? "", search_query: data.query, created_by: userId }));
      const { error } = await db.from("outreach_leads").upsert(rows, { onConflict: "place_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    return { found: found.length, added: fresh.length, existing: found.length - fresh.length };
  });

export const listLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ status: z.enum(["all", ...LEAD_STATUSES]).default("all") }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const { placesConfigured } = await import("@/lib/outreach.server");
    const db = untyped(supabaseAdmin);
    let q = db.from("outreach_leads").select(COLS).order("score", { ascending: false }).order("created_at", { ascending: false }).limit(300);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const { data: all } = await db.from("outreach_leads").select("status, messaged_at");
    const counts: Record<string, number> = { new: 0, messaged: 0, replied: 0, free_week: 0, paid: 0, skipped: 0 };
    const weekAgo = Date.now() - 7 * 86_400_000;
    let messagedThisWeek = 0;
    for (const r of (all ?? []) as Array<{ status: string; messaged_at: string | null }>) {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      if (r.messaged_at && new Date(r.messaged_at).getTime() >= weekAgo) messagedThisWeek += 1;
    }
    return { leads: (rows ?? []) as LeadRow[], counts, messagedThisWeek, placesConfigured: placesConfigured() };
  });

export const updateLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({ id: z.string().uuid(), status: z.enum(LEAD_STATUSES).optional(), note: z.string().max(1000).optional(), message: z.string().max(800).optional() }).parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.status) {
      patch["status"] = data.status;
      if (data.status === "messaged") {
        const { data: cur } = await db.from("outreach_leads").select("messaged_at").eq("id", data.id).maybeSingle();
        if (!(cur as { messaged_at: string | null } | null)?.messaged_at) patch["messaged_at"] = new Date().toISOString();
      }
    }
    if (data.note !== undefined) patch["note"] = data.note;
    if (data.message !== undefined) patch["message"] = data.message;
    const { error } = await db.from("outreach_leads").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Writes fresh messages for every lead still marked New (up to 100), keeping your status and notes. */
export const rewriteNewMessages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ hinglish: z.boolean().default(false) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeMessages } = await import("@/lib/outreach.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const { data: rows, error } = await db.from("outreach_leads").select("id,name,category").eq("status", "new").order("score", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    const list = (rows ?? []) as Array<{ id: string; name: string; category: string | null }>;
    if (!list.length) return { rewritten: 0 };
    const texts = await writeMessages(
      list.map((l) => ({ place_id: l.id, name: l.name, category: l.category, address: null, phone: null, website: null, maps_url: null, rating: null, reviews: null, photos: null, reasons: [] })),
      data.hinglish,
    );
    let n = 0;
    for (let i = 0; i < list.length; i += 1) {
      const text = texts[i];
      if (!text) continue;
      const { error: e } = await db.from("outreach_leads").update({ message: text, updated_at: new Date().toISOString() }).eq("id", list[i]!.id);
      if (!e) n += 1;
    }
    return { rewritten: n };
  });

/** Audits the best New leads that have not been audited yet (up to 20): Google listing facts plus a safe look at their website, then rewrites each message around the findings. */
export const auditNewLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ hinglish: z.boolean().default(false) }).parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeMessages } = await import("@/lib/outreach.server");
    const { fetchPublicPage } = await import("@/lib/site-fetch.server");
    const { analyzeHtml, auditFindings } = await import("@/lib/lead-audit");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const { data: rows, error } = await db
      .from("outreach_leads")
      .select("id,place_id,name,category,address,phone,website,maps_url,rating,reviews,photos")
      .eq("status", "new")
      .is("audited_at", null)
      .order("score", { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    const list = (rows ?? []) as Array<{ id: string; place_id: string; name: string; category: string | null; address: string | null; phone: string | null; website: string | null; maps_url: string | null; rating: number | null; reviews: number | null; photos: number | null }>;
    if (!list.length) return { audited: 0, withFindings: 0 };
    const audits: Array<string[]> = [];
    for (let i = 0; i < list.length; i += 5) {
      const batch = await Promise.all(
        list.slice(i, i + 5).map(async (l) => {
          const page = l.website ? await fetchPublicPage(l.website) : null;
          return auditFindings(l, page ? analyzeHtml(page.html, page.finalUrl) : null);
        }),
      );
      audits.push(...batch);
    }
    const texts = await writeMessages(list.map((l, i) => ({ ...l, reasons: [], findings: audits[i] ?? [] })), data.hinglish);
    let withFindings = 0;
    for (let i = 0; i < list.length; i += 1) {
      const findings = audits[i] ?? [];
      if (findings.length) withFindings += 1;
      const patch: Record<string, unknown> = { findings, audited_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      if (findings.length && texts[i]) patch["message"] = texts[i];
      await db.from("outreach_leads").update(patch).eq("id", list[i]!.id);
    }
    return { audited: list.length, withFindings };
  });

/** Gives one email address a free week (one generation, no autoposting). One grant per email. */
export const grantFreeWeek = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ email: z.string().trim().toLowerCase().email().max(255), note: z.string().max(200).default("") }).parse(i))
  .handler(async ({ data, context }) => {
    const userId = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const { error } = await db.from("free_week_grants").insert({ email: data.email, note: data.note, granted_by: userId });
    if (error) {
      if (/duplicate|unique/i.test(error.message)) throw new Error("That email already has a free week.");
      throw new Error(error.message);
    }
    return { ok: true };
  });

export const listFreeWeeks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const { data } = await db.from("free_week_grants").select("id,email,note,created_at,expires_at,claimed_at,claimed_user_id").order("created_at", { ascending: false }).limit(50);
    const rows = (data ?? []) as Array<{ id: string; email: string; note: string; created_at: string; expires_at: string; claimed_at: string | null; claimed_user_id: string | null }>;
    const ids = rows.map((r) => r.claimed_user_id).filter((x): x is string => Boolean(x));
    const used = new Set<string>();
    if (ids.length) {
      const { data: passes } = await db.from("one_time_passes").select("user_id, used_at").in("user_id", ids).like("razorpay_order_id", "free-%");
      for (const p of (passes ?? []) as Array<{ user_id: string; used_at: string | null }>) if (p.used_at) used.add(p.user_id);
    }
    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      note: r.note,
      created_at: r.created_at,
      state: r.claimed_user_id && used.has(r.claimed_user_id) ? "generated" : r.claimed_at ? "signed_up" : new Date(r.expires_at).getTime() < now ? "expired" : "waiting",
    }));
  });
