import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { ROOT_EMAIL as PRIMARY_ROOT_EMAIL, isRootEmail } from "@/lib/root-email";

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

async function getAccess(context: Ctx) {
  const { data } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId);
  let roles = (data ?? []).map((r) => r.role as string);

  // Self-healing bootstrap: PRIMARY_ROOT_EMAIL is meant to always have
  // root access, but nothing ever actually inserted that row — it was
  // only ever used defensively (to block demoting/deleting it). If this
  // account has no roles yet and its email matches, grant root now
  // instead of leaving them permanently locked out of their own portal.
  // Harmless to repeat: only fires when roles is empty.
  if (roles.length === 0) {
    const { data: authUser } = await context.supabase.auth.getUser();
    const email = authUser.user?.email?.toLowerCase();
    if (isRootEmail(email)) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("user_roles")
        .upsert(
          { user_id: context.userId, email, role: "root" },
          { onConflict: "email,role" },
        );
      roles = ["root"];
    }
  }

  return {
    roles,
    isRoot: roles.includes("root"),
    isAdmin: roles.includes("admin") || roles.includes("root"),
  };
}

async function assertAdmin(context: Ctx) {
  const access = await getAccess(context);
  if (!access.isAdmin) throw new Error("Forbidden");
  return access;
}

async function assertRoot(context: Ctx) {
  const access = await getAccess(context);
  if (!access.isRoot) throw new Error("Root access required");
  return access;
}

const grantInput = z.object({
  email: z.string().email().max(255),
  role: z.enum(["viewer", "editor", "admin", "root"]),
});

/** Rough billing-period length used only to estimate a renewal date for
 *  display — no exact next-charge date is stored anywhere currently. */
function estimateRenewal(createdAt: string, billingPeriod: string): string | null {
  const start = new Date(createdAt);
  if (Number.isNaN(start.getTime())) return null;
  const next = new Date(start);
  if (billingPeriod === "yearly") next.setFullYear(next.getFullYear() + 1);
  else next.setMonth(next.getMonth() + 1);
  return next.toISOString();
}

export const getAdminStats = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await assertAdmin(context);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [profiles, subs, content, roles] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, email, full_name, plan, created_at"),
      supabaseAdmin
        .from("subscriptions")
        .select("user_id, plan, price_cents, billing_period, status, created_at, current_period_end, auto_renew")
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("content_items").select("id, status, type, impressions, clicks"),
      supabaseAdmin.from("user_roles").select("id, user_id, email, role, created_at"),
    ]);

    const subRows = subs.data ?? [];
    const active = subRows.filter((s) => s.status === "active");
    const expired = subRows.filter((s) => s.status === "cancelled");
    const contentRows = content.data ?? [];
    const profileRows = profiles.data ?? [];
    const roleRows = roles.data ?? [];

    // subRows is already newest-first, so the first match per user is
    // their current/most recent subscription.
    const latestSubByUser = new Map<string, (typeof subRows)[number]>();
    for (const s of subRows) {
      if (!latestSubByUser.has(s.user_id)) latestSubByUser.set(s.user_id, s);
    }

    // Anyone who signed up but has no profile row yet must still appear in the list.
    const knownIds = new Set(profileRows.map((p) => p.id));
    const extraUsers: Array<{ id: string; email: string; full_name: string | null; plan: string | null; created_at: string }> = [];
    try {
      for (let page = 1; page <= 20; page++) {
        const { data: authPage } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
        const batch = authPage?.users ?? [];
        for (const u of batch) {
          if (!knownIds.has(u.id)) {
            extraUsers.push({ id: u.id, email: u.email ?? "", full_name: null, plan: null, created_at: u.created_at });
          }
        }
        if (batch.length < 1000) break;
      }
    } catch {
      // The profile list is still shown if the auth listing is unavailable.
    }

    // On the test site, people still waiting for approval are not subscribers yet.
    const { approvalRequired } = await import("@/lib/approval.server");
    const { isRootEmail } = await import("@/lib/root-email");
    let approvedSet: Set<string> | null = null;
    if (approvalRequired()) {
      const { data: ap } = await supabaseAdmin.from("profiles").select("id").not("approved_at" as never, "is", null);
      approvedSet = new Set((((ap as unknown as Array<{ id: string }> | null) ?? [])).map((r) => r.id));
      for (const r of roleRows) if (r.user_id && (r.role === "admin" || r.role === "root")) approvedSet.add(r.user_id);
    }
    const visibleUsers = [...profileRows, ...extraUsers].filter((p) => !approvedSet || approvedSet.has(p.id) || isRootEmail(p.email));

    // Suspended accounts (column may not exist yet: then nobody is suspended).
    const disabledIds = new Set<string>();
    {
      const { untyped } = await import("@/lib/untyped-db.server");
      const { data: dis } = await untyped(supabaseAdmin).from("profiles").select("id").not("disabled_at", "is", null);
      for (const r of (dis as Array<{ id: string }> | null) ?? []) disabledIds.add(r.id);
    }

    const subscriberRows = visibleUsers.map((p) => {
      const sub = latestSubByUser.get(p.id);
      const paid = sub?.status === "active";
      const autoRenew = paid && !!(sub as { auto_renew?: boolean | null }).auto_renew;
      const periodEnd = (sub as { current_period_end?: string | null } | undefined)?.current_period_end ?? null;
      const fallbackEnd = paid && sub?.created_at ? estimateRenewal(sub.created_at, sub.billing_period) : null;
      const end = paid ? periodEnd ?? fallbackEnd : null;
      return {
        id: p.id,
        email: p.email,
        fullName: p.full_name,
        plan: paid ? (sub?.plan ?? p.plan ?? "starter") : null,
        billingPeriod: !paid ? null : /year|annual/i.test(sub?.billing_period ?? "") ? "Annually" : "Monthly",
        amount: paid ? (sub?.price_cents ?? 0) / 100 : null,
        autoRenew,
        status: sub?.status ?? "none",
        disabled: disabledIds.has(p.id),
        startDate: paid ? sub?.created_at ?? null : null,
        // Auto-renew ON: no end date, only the next renewal. OFF: the plan stops at the end date.
        endDate: paid && !autoRenew ? end : null,
        nextRenewal: paid && autoRenew ? end : null,
      };
    });

    return {
      isRoot: access.isRoot,
      primaryRootEmail: PRIMARY_ROOT_EMAIL,
      subscribers: visibleUsers.length,
      activeSubscriptions: active.length,
      expiredSubscriptions: expired.length,
      mrr: active.reduce((sum, s) => sum + (s.price_cents ?? 0), 0) / 100,
      contentGenerated: contentRows.length,
      contentPosted: contentRows.filter((c) => c.status === "posted").length,
      impressions: contentRows.reduce((s, c) => s + (c.impressions ?? 0), 0),
      planSplit: ["starter", "growth", "scale"].map((plan) => ({
        plan,
        count: profileRows.filter((p) => p.plan === plan).length,
      })),
      billingCycleSplit: {
        monthly: active.filter((s) => s.billing_period !== "yearly").length,
        yearly: active.filter((s) => s.billing_period === "yearly").length,
      },
      subscriberRows,
      recentUsers: [...profileRows]
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .slice(0, 8),
      users: [...profileRows]
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .map((p) => ({
          ...p,
          roles: roleRows.filter((r) => r.user_id === p.id).map((r) => r.role as string),
        })),
      roles: roleRows,
    };
  });

/** Month-by-month business growth for the last 12 months (admin only). */
export const getGrowthSeries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [profiles, subs] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, created_at"),
      supabaseAdmin
        .from("subscriptions")
        .select("user_id, plan, price_cents, billing_period, status, created_at, cancelled_at, current_period_end"),
    ]);
    const now = new Date();
    const months: Array<{ key: string; label: string; start: number; end: number }> = [];
    for (let i = 11; i >= 0; i--) {
      const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1);
      const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1) - 1;
      const d = new Date(start);
      months.push({
        key: d.toISOString().slice(0, 7),
        label: d.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
        start,
        end,
      });
    }
    const paid = (subs.data ?? []).filter((s) => ["starter", "growth", "scale"].includes(s.plan));
    const ts = (v: string | null) => (v ? new Date(v).getTime() : null);
    const profileTimes = (profiles.data ?? []).map((p) => new Date(p.created_at).getTime());

    return months.map((m) => {
      // A subscription counts in a month if it had started by month end and had not ended before month start.
      const live = paid.filter((s) => {
        const started = ts(s.created_at) ?? 0;
        const ended = ts(s.cancelled_at) ?? ts(s.current_period_end) ?? Number.POSITIVE_INFINITY;
        return started <= m.end && ended >= m.start;
      });
      const byPlan = (plan: string) => live.filter((s) => s.plan === plan).length;
      const yearly = live.filter((s) => s.billing_period !== "monthly");
      const monthly = live.filter((s) => s.billing_period === "monthly");
      const price = (s: (typeof live)[number]) => (s.price_cents ?? 0) / 100;
      return {
        month: m.label,
        subscribers: profileTimes.filter((t) => t <= m.end).length,
        newSignups: profileTimes.filter((t) => t >= m.start && t <= m.end).length,
        paying: live.length,
        starter: byPlan("starter"),
        growth: byPlan("growth"),
        scale: byPlan("scale"),
        monthlyBilled: monthly.length,
        annualBilled: yearly.length,
        mrr: Math.round(monthly.reduce((a, s) => a + price(s), 0) + yearly.reduce((a, s) => a + price(s) / 12, 0)),
      };
    });
  });

const editSubscriberInput = z.object({
  userId: z.string().uuid(),
  plan: z.enum(["starter", "growth", "scale"]),
  status: z.enum(["active", "cancelled"]),
});

/**
 * Admin override for a subscriber's plan/status — e.g. comping an
 * account, manually extending access, or shutting one off without
 * going through Razorpay. Follows the same pattern already used for a
 * real plan switch: cancel every other live subscription for that user,
 * then write the new one, so "current plan" (derived from the newest
 * active/pending row, same as the user-facing plan page) stays
 * unambiguous. price_cents is 0 — this is an admin action, not a
 * payment.
 */
export const editSubscriber = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => editSubscriberInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: existing, error: existingError } = await supabaseAdmin
      .from("subscriptions")
      .select("id")
      .eq("user_id", data.userId)
      .in("status", ["pending", "active"]);
    if (existingError) throw new Error(existingError.message);

    for (const row of existing ?? []) {
      const { error } = await supabaseAdmin
        .from("subscriptions")
        .update({ status: "cancelled" })
        .eq("id", row.id);
      if (error) throw new Error(error.message);
    }

    if (data.status === "active") {
      const { error } = await supabaseAdmin.from("subscriptions").insert({
        user_id: data.userId,
        plan: data.plan,
        price_cents: 0,
        billing_period: "monthly",
        payment_method: "admin",
        status: "active",
      } as never);
      if (error) throw new Error(error.message);
    }

    return { ok: true };
  });

/** Suspend or re-enable a subscriber. Takes effect on their very next click. */
export const setSubscriberDisabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid(), disabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    if (data.userId === context.userId) throw new Error("You cannot suspend your own account.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const { isRootEmail } = await import("@/lib/root-email");
    const { data: target } = await supabaseAdmin.auth.admin.getUserById(data.userId);
    const { data: roleRows } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", data.userId).in("role", ["admin", "root"]);
    if (isRootEmail(target?.user?.email) || (roleRows ?? []).length > 0) {
      throw new Error("Admin and root accounts cannot be suspended. Remove their role first.");
    }
    const { error } = await untyped(supabaseAdmin)
      .from("profiles")
      .upsert(
        {
          id: data.userId,
          email: target?.user?.email ?? "",
          disabled_at: data.disabled ? new Date().toISOString() : null,
          disabled_by: data.disabled ? context.userId : null,
        },
        { onConflict: "id" },
      );
    if (error) throw new Error(/disabled_at/i.test(error.message) ? "Run the account-disable SQL on this database first." : error.message);
    // Also stop them signing in again / refreshing their session (best effort).
    try {
      await supabaseAdmin.auth.admin.updateUserById(data.userId, { ban_duration: data.disabled ? "876000h" : "none" });
    } catch {
      /* the app-level check above already blocks them */
    }
    return { ok: true as const };
  });

export const getAutomationSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getAutomationSetting } = await import("@/lib/app-settings.server");
    return {
      canEdit: access.isRoot,
      autoGenerate: await getAutomationSetting(supabaseAdmin as never, "auto_generate_enabled"),
      autopost: await getAutomationSetting(supabaseAdmin as never, "autopost_enabled"),
    };
  });

export const setAutomationSetting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        key: z.enum(["auto_generate_enabled", "autopost_enabled"]),
        value: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await assertAdmin(context);
    if (!access.isRoot) throw new Error("Only root can change automation switches");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: authUser } = await context.supabase.auth.getUser();
    const { error } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("app_settings")
      .upsert(
        {
          key: data.key,
          value: data.value,
          updated_at: new Date().toISOString(),
          updated_by: authUser.user?.email ?? context.userId,
        },
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const grantRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => grantInput.parse(input))
  .handler(async ({ data, context }) => {
    const access = await assertAdmin(context);
    if (data.role === "root" && !access.isRoot) {
      throw new Error("Only root can grant root access");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const email = data.email.toLowerCase();

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("email", email)
      .maybeSingle();

    const { error } = await supabaseAdmin
      .from("user_roles")
      .upsert(
        { user_id: profile?.id ?? null, email, role: data.role },
        { onConflict: "email,role" },
      );
    if (error) throw new Error(error.message);

    return { ok: true, pending: !profile };
  });

export const revokeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const access = await assertAdmin(context);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("user_roles")
      .select("email, role")
      .eq("id", data.id)
      .maybeSingle();

    if (row?.role === "root") {
      if (!access.isRoot) throw new Error("Only root can revoke root access");
      if (isRootEmail(row.email)) {
        throw new Error("The primary root account cannot be demoted");
      }
    }

    const { error } = await supabaseAdmin.from("user_roles").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertRoot(context);
    if (data.userId === context.userId) throw new Error("You cannot remove your own account");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();

    if (isRootEmail(profile?.email)) {
      throw new Error("The primary root account cannot be removed");
    }

    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Recent generated posts with the brain's decisions: pillar, hook, angle, reason, editor score, poster design status. */
export const getGenerationDecisions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("content_items")
      .select("id, title, type, scheduled_date, created_at, brand_id, style_meta" as never)
      .not("style_meta" as never, "is", null)
      .order("created_at", { ascending: false })
      .limit(80);
    const rows = (data ?? []) as unknown as Array<{
      id: string;
      title: string | null;
      type: string;
      scheduled_date: string | null;
      created_at: string;
      brand_id: string | null;
      style_meta: Record<string, unknown> | null;
    }>;
    const ids = [...new Set(rows.map((r) => r.brand_id).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: brands } = await supabaseAdmin.from("brand_profiles").select("id, business_name").in("id", ids);
      for (const b of (brands ?? []) as unknown as Array<{ id: string; business_name?: string | null }>) names.set(b.id, b.business_name ?? "");
    }
    return {
      items: rows.map((r) => {
        const m = (r.style_meta ?? {}) as { pillar?: string; hook?: string; angle?: string; why?: string; recipe?: string; template?: string; design?: string; q?: { score?: number; fixed?: boolean; note?: string } };
        return {
          id: r.id,
          title: r.title ?? "",
          type: r.type,
          date: r.scheduled_date,
          brand: r.brand_id ? names.get(r.brand_id) ?? "" : "",
          pillar: m.pillar ?? "",
          hook: m.hook ?? "",
          angle: m.angle ?? "",
          why: m.why ?? "",
          recipe: m.recipe ?? "",
          template: m.template ?? "",
          design: m.design ?? "",
          score: m.q?.score ?? null,
          rewritten: !!m.q?.fixed,
          note: m.q?.note ?? "",
        };
      }),
    };
  });

type Check = { label: string; status: "ok" | "warn" | "bad"; detail: string };

/** Pre-flight check before generating a week: is each brand's profile, photos, Brain and footage ready, and are the services switched on. */
export const getBrandReadiness = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ search: z.string().max(80).optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { posterComposerEnabled } = await import("@/lib/content.server");

    let q = supabaseAdmin.from("brand_profiles").select("*").order("updated_at", { ascending: false }).limit(12);
    if (data.search?.trim()) q = q.ilike("business_name", `%${data.search.trim()}%`);
    const { data: brands } = await q;

    const set = (k: string) => Boolean(process.env[k]?.trim());
    const services: Check[] = [
      { label: "Text writer key (OpenRouter or Groq)", status: set("OPENROUTER_API_KEY") || set("GROQ_API_KEY") ? "ok" : "bad", detail: "" },
      { label: "Image generator key (fal)", status: set("FAL_KEY") ? "ok" : "bad", detail: "needed when no stock or own photo fits" },
      { label: "Video renderer key (Shotstack)", status: set("SHOTSTACK_API_KEY") ? "ok" : "bad", detail: "needed for reels" },
      { label: "Pixabay key", status: set("PIXABAY_API_KEY") ? "ok" : "warn", detail: "stock clips and photos" },
      { label: "Pexels key", status: set("PEXELS_API_KEY") ? "ok" : "warn", detail: "optional second clip source" },
      { label: "Poster text design", status: posterComposerEnabled() ? "ok" : "bad", detail: posterComposerEnabled() ? "on" : "POSTER_COMPOSER is off, posters will have no text" },
      { label: "Brain director", status: process.env["BRAIN_DIRECTOR"] === "off" ? "warn" : "ok", detail: process.env["BRAIN_DIRECTOR"] === "off" ? "off, rotation only" : "on" },
    ];

    const profileFields = [
      "business_name", "website", "description", "products_services", "icp", "propositions", "tone", "keywords",
      "industry", "current_offers", "testimonials", "competitors", "locations", "languages", "voice_dos_donts", "compliance_notes",
    ];

    const result = [];
    for (const b of (brands ?? []) as unknown as Array<Record<string, unknown>>) {
      const id = String(b["id"]);
      const uid = String(b["user_id"]);
      const filled = profileFields.filter((f) => String(b[f] ?? "").trim().length > 0);
      const missing = profileFields.filter((f) => !filled.includes(f));
      const bucket = supabaseAdmin.storage.from("content-media");
      const count = async (folder: string) =>
        ((await bucket.list(`${uid}/brand/${id}/${folder}`, { limit: 100 })).data ?? []).filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name)).length;
      const [hero, assets] = await Promise.all([count("products"), count("assets")]);
      const [pb, know, broll, failed] = await Promise.all([
        supabaseAdmin.from("brand_playbooks" as never).select("playbook, updated_at, source_updated_at").eq("brand_id", id).maybeSingle(),
        supabaseAdmin.from("brand_knowledge" as never).select("id", { count: "exact", head: true }).eq("brand_id" as never, id as never),
        supabaseAdmin.from("brand_media" as never).select("id", { count: "exact", head: true }).eq("brand_id", id).eq("kind", "broll"),
        supabaseAdmin
          .from("content_items")
          .select("id", { count: "exact", head: true })
          .eq("brand_id", id)
          .eq("status", "failed")
          .gte("created_at", new Date(Date.now() - 14 * 86_400_000).toISOString()),
      ]);
      const pbRow = pb.data as unknown as { playbook?: { pillars?: unknown[]; photo_subjects?: unknown[] }; source_updated_at?: string | null } | null;
      const pillars = pbRow?.playbook?.pillars?.length ?? 0;
      const stale = !!pbRow?.source_updated_at && new Date(pbRow.source_updated_at).getTime() < new Date(String(b["updated_at"])).getTime();
      const brollCount = (broll as { count: number | null }).count ?? 0;
      const knowCount = (know as { count: number | null }).count ?? 0;
      const failedCount = (failed as { count: number | null }).count ?? 0;

      const checks: Check[] = [
        {
          label: "Brand Profile",
          status: filled.length >= 13 ? "ok" : filled.length >= 9 ? "warn" : "bad",
          detail: `${filled.length} of ${profileFields.length} fields filled${missing.length ? `. Empty: ${missing.join(", ")}` : ""}`,
        },
        { label: "Hero product photos", status: hero >= 3 ? "ok" : hero >= 1 ? "warn" : "bad", detail: `${hero} uploaded (3 or more recommended)` },
        { label: "Brand Assets images", status: assets > 0 ? "ok" : "warn", detail: `${assets} uploaded` },
        { label: "Brand documents read by the Brain", status: knowCount > 0 ? "ok" : "warn", detail: `${knowCount} item(s)` },
        {
          label: "Playbook",
          status: pillars >= 5 && !stale ? "ok" : pillars >= 5 ? "warn" : "bad",
          detail: pillars ? `${pillars} pillars${stale ? ", older than the latest profile edit (rebuilds on the next generation)" : ", up to date"}` : "not built yet: save the Brand Profile",
        },
        { label: "Footage library", status: brollCount >= 8 ? "ok" : brollCount >= 1 ? "warn" : "warn", detail: `${brollCount} clip(s) ready (8 or more is good)` },
        { label: "Failed pieces, last 14 days", status: failedCount === 0 ? "ok" : "warn", detail: String(failedCount) },
      ];
      result.push({ id, name: String(b["business_name"] ?? ""), industry: String(b["industry"] ?? ""), checks });
    }
    return { services, brands: result };
  });

/** Editor scores of recently generated content, by week, for the Admin quality view. */
export const getQualityStats = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { summarizeQuality } = await import("@/lib/quality-stats");
    const since = new Date(Date.now() - 56 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from("content_items")
      .select("created_at, style_meta")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(error.message);
    return summarizeQuality((data ?? []) as unknown as Array<{ created_at: string; style_meta: unknown }>);
  });

/** Growth Plan per brand: the stored plan and assessment, Brand Strength baseline and latest, and the real funnel mix of generated posts. */
export const getGrowthPlans = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ search: z.string().max(80).optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin.from("brand_profiles").select("id, business_name, industry, updated_at").order("updated_at", { ascending: false }).limit(12);
    if (data.search?.trim()) q = q.ilike("business_name", `%${data.search.trim()}%`);
    const { data: brands } = await q;
    const since = new Date(Date.now() - 28 * 86_400_000).toISOString();
    const out = [];
    for (const b of (brands ?? []) as Array<{ id: string; business_name: string | null; industry: string | null }>) {
      const [gp, snaps, items] = await Promise.all([
        supabaseAdmin.from("brand_growth_plans" as never).select("plan, assessment, built_on, updated_at").eq("brand_id", b.id).maybeSingle(),
        supabaseAdmin.from("brand_strength_snapshots" as never).select("score, snapshot_date, is_baseline").eq("brand_id", b.id).order("snapshot_date", { ascending: true }),
        supabaseAdmin.from("content_items").select("style_meta").eq("brand_id", b.id).gte("created_at", since),
      ]);
      const stages: Record<string, number> = { reach: 0, trust: 0, consider: 0, convert: 0 };
      let tagged = 0;
      let total = 0;
      for (const r of (items.data ?? []) as unknown as Array<{ style_meta: Record<string, unknown> | null }>) {
        total += 1;
        const st = r.style_meta?.["growth_stage"];
        if (typeof st === "string" && st in stages) { stages[st] = (stages[st] ?? 0) + 1; tagged += 1; }
      }
      const s = (snaps.data ?? []) as unknown as Array<{ score: number; snapshot_date: string }>;
      const row = gp.data as unknown as { plan: unknown; assessment: unknown; built_on: string; updated_at: string } | null;
      out.push({
        id: b.id,
        name: b.business_name ?? "",
        industry: b.industry ?? "",
        plan: row?.plan ?? null,
        assessment: row?.assessment ?? null,
        builtOn: row?.built_on ?? null,
        baseline: s[0] ?? null,
        latest: s.length ? s[s.length - 1]! : null,
        stages,
        tagged,
        total,
      });
    }
    return { brands: out };
  });

/** What each brand has cost: this week (7 days), this month (30 days) and all time, split by provider. */
export const getApiCosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { costOf, PROVIDER } = await import("@/lib/api-costs");
    type Row = { kind: string; brand_id: string | null; units: number | null; cost_usd: number | null; created_at: string };
    const rows: Row[] = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data } = await supabaseAdmin.from("ai_usage" as never).select("kind, brand_id, units, cost_usd, created_at").order("created_at", { ascending: false }).range(from, from + 999);
      const page = (data ?? []) as unknown as Row[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
    const weekAgo = Date.now() - 7 * 86_400_000;
    const monthAgo = Date.now() - 30 * 86_400_000;
    type Acc = { week: number; month: number; all: number; calls: number; byProvider: Record<string, number> };
    const blank = (): Acc => ({ week: 0, month: 0, all: 0, calls: 0, byProvider: {} });
    const per = new Map<string, Acc>();
    const total = blank();
    const providers: Record<string, number> = {};
    for (const r of rows) {
      const cost = r.cost_usd ?? costOf(r.kind, r.units);
      const t = Date.parse(r.created_at);
      const provider = PROVIDER[r.kind as keyof typeof PROVIDER] ?? r.kind;
      const key = r.brand_id ?? "none";
      const a = per.get(key) ?? blank();
      per.set(key, a);
      for (const x of [a, total]) {
        x.all += cost; x.calls += 1;
        if (t >= monthAgo) x.month += cost;
        if (t >= weekAgo) x.week += cost;
        x.byProvider[provider] = (x.byProvider[provider] ?? 0) + cost;
      }
      providers[provider] = (providers[provider] ?? 0) + cost;
    }
    const ids = [...per.keys()].filter((k) => k !== "none");
    const names = new Map<string, string>();
    if (ids.length) {
      const { data } = await supabaseAdmin.from("brand_profiles").select("id, business_name").in("id", ids);
      for (const b of (data ?? []) as Array<{ id: string; business_name: string | null }>) names.set(b.id, b.business_name ?? "Unnamed");
    }
    const brands = [...per.entries()].map(([id, a]) => ({ id, name: id === "none" ? "Not linked to a brand (before tracking, or shared work)" : names.get(id) ?? "Deleted brand", ...a })).sort((x, y) => y.all - x.all);
    return { brands, total, providers, since: rows.length ? rows[rows.length - 1]!.created_at : null };
  });

const COST_DAYS = [7, 14, 30, 90] as const;

/** Daily cost per API (IST days) for one brand or all brands, plus the list of brands for the dropdown. */
export const getCostSeries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid().nullable().optional(), days: z.number().int().min(1).max(365).optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { costOf, PROVIDER } = await import("@/lib/api-costs");
    const days = data.days ?? COST_DAYS[2];
    const istDay = (iso: string | number) => new Date((typeof iso === "number" ? iso : Date.parse(iso)) + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const dayList: string[] = [];
    for (let i = days - 1; i >= 0; i -= 1) dayList.push(istDay(Date.now() - i * 86_400_000));
    const since = new Date(Date.now() - (days + 1) * 86_400_000).toISOString();
    type Row = { kind: string; units: number | null; cost_usd: number | null; created_at: string };
    const rows: Row[] = [];
    for (let from = 0; from < 100000; from += 1000) {
      let q = supabaseAdmin.from("ai_usage" as never).select("kind, units, cost_usd, created_at").gte("created_at", since).order("created_at", { ascending: true }).range(from, from + 999);
      if (data.brandId) q = q.eq("brand_id", data.brandId);
      const { data: page } = await q;
      const list = (page ?? []) as unknown as Row[];
      rows.push(...list);
      if (list.length < 1000) break;
    }
    const apis = ["fal (images)", "fal (video)", "Shotstack", "HeyGen", "Text AI", "Stock (free)"];
    const cost: Record<string, Record<string, number>> = {};
    const calls: Record<string, Record<string, number>> = {};
    for (const a of apis) { cost[a] = {}; calls[a] = {}; }
    for (const r of rows) {
      const api = PROVIDER[r.kind as keyof typeof PROVIDER] ?? "Text AI";
      const d = istDay(r.created_at);
      if (!dayList.includes(d)) continue;
      cost[api] ??= {}; calls[api] ??= {};
      cost[api]![d] = (cost[api]![d] ?? 0) + (r.cost_usd ?? costOf(r.kind, r.units));
      calls[api]![d] = (calls[api]![d] ?? 0) + 1;
    }
    const { data: brands } = await supabaseAdmin.from("brand_profiles").select("id, business_name").order("business_name", { ascending: true }).limit(500);
    return {
      days: dayList,
      apis,
      cost,
      calls,
      brands: ((brands ?? []) as Array<{ id: string; business_name: string | null }>).map((b) => ({ id: b.id, name: b.business_name || "Unnamed" })),
    };
  });

/** Admin "Library" tab: every brand's stored photos and clips (stock, AI-made and generated), with preview links. */
export const getBrandLibrary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid().nullable().optional(), kind: z.enum(["all", "photo", "broll", "art", "video"]).optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
    const { data: brands } = await db.from("brand_profiles").select("id, business_name").order("business_name", { ascending: true }).limit(500);
    // counts per brand and kind
    const counts: Record<string, Record<string, number>> = {};
    for (let from = 0; from < 20000; from += 1000) {
      const { data: page } = await db.from("brand_media").select("brand_id, kind").range(from, from + 999);
      const list = (page ?? []) as Array<{ brand_id: string | null; kind: string }>;
      for (const r of list) {
        const k = r.brand_id ?? "none";
        counts[k] ??= {};
        counts[k]![r.kind] = (counts[k]![r.kind] ?? 0) + 1;
      }
      if (list.length < 1000) break;
    }
    type LibraryItem = {
      id: string; kind: string; source: string | null; prompt: string | null; tags: string[] | null; author: string | null; source_url: string | null;
      storage_path: string; used_count: number | null; last_used_at: string | null; created_at: string; duration_s: number | null; url: string | null;
    };
    let items: LibraryItem[] = [];
    if (data.brandId) {
      let q = db.from("brand_media").select("id, kind, source, prompt, tags, author, source_url, storage_path, used_count, last_used_at, created_at, duration_s").eq("brand_id", data.brandId).order("created_at", { ascending: false }).limit(300);
      if (data.kind && data.kind !== "all") q = q.eq("kind", data.kind);
      const { data: rows } = await q;
      const list = (rows ?? []) as unknown as Array<Omit<LibraryItem, "url">>;
      const bucket = supabaseAdmin.storage.from("content-media");
      const signed = await bucket.createSignedUrls(list.map((r) => r.storage_path), 3600);
      const byPath = new Map((signed.data ?? []).map((s) => [s.path, s.signedUrl]));
      items = list.map((r) => ({ ...r, url: byPath.get(r.storage_path) ?? null }));
    }
    return {
      brands: ((brands ?? []) as Array<{ id: string; business_name: string | null }>).map((b) => ({ id: b.id, name: b.business_name || "Unnamed", counts: counts[b.id] ?? {} })),
      items,
    };
  });

export const deleteLibraryItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
    const { data: row } = await db.from("brand_media").select("storage_path").eq("id", data.id).maybeSingle();
    if (!row) return { ok: false as const };
    await supabaseAdmin.storage.from("content-media").remove([String((row as { storage_path: string }).storage_path)]);
    await db.from("brand_media").delete().eq("id", data.id);
    return { ok: true as const };
  });

/**
 * Admin "Library" tab: copies the plain photos of earlier posts (made before the poster layer existed, so no text is
 * drawn on them) into the brand library, so they are reused instead of paying for new ones. Skips files already
 * in the library (same file fingerprint). Does a small batch per call; call again until `remaining` is 0.
 */
export const backfillRawPhotos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { extractTags } = await import("@/lib/media-library.server");
    const { aspectForType } = await import("@/lib/content.server");
    const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
    const bucket = supabaseAdmin.storage.from("content-media");

    const { data: brand } = await db.from("brand_profiles").select("id, user_id").eq("id", data.brandId).maybeSingle();
    if (!brand) throw new Error("Brand not found");
    const userId = (brand as { user_id: string }).user_id;

    // fingerprints of files already in this brand's library
    const have = new Set<string>();
    const listAll = async (folder: string) => {
      const out: Array<{ name: string; metadata?: { eTag?: string } | null }> = [];
      for (let offset = 0; offset < 5000; offset += 1000) {
        const { data: page } = await bucket.list(folder, { limit: 1000, offset });
        const list = (page ?? []) as Array<{ name: string; metadata?: { eTag?: string } | null }>;
        out.push(...list);
        if (list.length < 1000) break;
      }
      return out;
    };
    for (const f of await listAll(`library/${userId}/${data.brandId}`)) if (f.metadata?.eTag) have.add(f.metadata.eTag);
    const mine = new Map((await listAll(userId)).map((f) => [`${userId}/${f.name}`, f.metadata?.eTag ?? ""]));

    const { data: rows } = await db
      .from("content_items")
      .select("id, type, title, summary, image_prompt, image_url")
      .eq("brand_id", data.brandId)
      .not("image_url", "is", null)
      .neq("type", "blog")
      .filter("style_meta->>design", "is", null)
      .order("scheduled_date", { ascending: true })
      .limit(1000);
    type Row = { id: string; type: string; title: string | null; summary: string | null; image_prompt: string | null; image_url: string };
    const todo: Row[] = [];
    const seen = new Set<string>();
    for (const r of (rows ?? []) as Row[]) {
      const tag = mine.get(r.image_url) ?? "";
      if (!tag || have.has(tag) || seen.has(tag)) continue; // already stored, or the same file used by sibling posts
      seen.add(tag);
      todo.push(r);
    }

    let copied = 0;
    for (const r of todo.slice(0, 20)) {
      const dest = `library/${userId}/${data.brandId}/photo-${crypto.randomUUID()}.png`;
      const cp = await bucket.copy(r.image_url, dest);
      if (cp.error) continue;
      const text = `${r.title ?? ""} ${r.image_prompt ?? ""} ${r.summary ?? ""}`;
      await db.from("brand_media").insert({
        user_id: userId, brand_id: data.brandId, kind: "photo", aspect: aspectForType(r.type), storage_path: dest,
        prompt: text.slice(0, 500), tags: extractTags(text), source: null, used_count: 0, last_used_at: "2000-01-01T00:00:00.000Z",
      });
      copied += 1;
    }
    return { copied, remaining: Math.max(0, todo.length - copied), alreadyStored: (rows ?? []).length - todo.length };
  });

/** Visitors, time spent and plan purchases for the admin Traffic tab (admin only). */
export const getSiteAnalytics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ days: z.number().int().min(1).max(365) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
    const ist = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

    const [visitsRes, subsRes, passRes, signupsRes] = await Promise.all([
      db.from("site_visits").select("site, visitor_id, session_id, path, referrer, device, seconds, started_at, country, region, city, lat, lon, browser, os").gte("started_at", since).order("started_at", { ascending: false }).limit(50000),
      db.from("subscriptions").select("plan, price_cents, billing_period, status, created_at, payment_method").gte("created_at", since),
      db.from("one_time_passes").select("amount_paise, status, paid_at").eq("status", "paid").gte("paid_at", since),
      db.from("profiles").select("id", { count: "exact", head: true }).gte("created_at", since),
    ]);

    type V = { site: "landing" | "app"; visitor_id: string; session_id: string; path: string; referrer: string | null; device: string | null; seconds: number; started_at: string; country: string | null; region: string | null; city: string | null; lat: number | null; lon: number | null; browser: string | null; os: string | null };
    const visits = (visitsRes.data ?? []) as V[];

    const summarise = (rows: V[]) => {
      const visitors = new Set(rows.map((r) => r.visitor_id));
      const sessions = new Map<string, number>();
      for (const r of rows) sessions.set(r.session_id, (sessions.get(r.session_id) ?? 0) + r.seconds);
      const total = [...sessions.values()].reduce((a, b) => a + b, 0);
      return { visitors: visitors.size, pageViews: rows.length, sessions: sessions.size, avgSessionSeconds: sessions.size ? Math.round(total / sessions.size) : 0 };
    };

    const daily = new Map<string, { date: string; landing: Set<string>; app: Set<string> }>();
    for (let i = data.days - 1; i >= 0; i--) {
      const d = ist(new Date(Date.now() - i * 86_400_000).toISOString());
      daily.set(d, { date: d, landing: new Set(), app: new Set() });
    }
    for (const v of visits) daily.get(ist(v.started_at))?.[v.site].add(v.visitor_id);

    const count = <T extends string>(rows: V[], pick: (v: V) => T | null) => {
      const m = new Map<string, number>();
      for (const r of rows) {
        const k = pick(r);
        if (k) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, views]) => ({ name, views }));
    };

    // Plan purchases: paid subscriptions (admin grants with price 0 are listed apart).
    const subs = (subsRes.data ?? []) as Array<{ plan: string; price_cents: number | null; billing_period: string | null; status: string; created_at: string; payment_method: string | null }>;
    const plans = new Map<string, { plan: string; period: string; purchases: number; revenueCents: number; active: number }>();
    for (const s of subs) {
      if (!s.price_cents || s.payment_method === "admin") continue;
      const key = `${s.plan}|${s.billing_period ?? ""}`;
      const row = plans.get(key) ?? { plan: s.plan, period: s.billing_period ?? "", purchases: 0, revenueCents: 0, active: 0 };
      row.purchases += 1;
      row.revenueCents += s.price_cents;
      if (s.status === "active") row.active += 1;
      plans.set(key, row);
    }
    const passes = (passRes.data ?? []) as Array<{ amount_paise: number }>;

    // Where visitors are: grouped by visitor (not page view) and by time spent per visit.
    const countryName = (() => { try { const dn = new Intl.DisplayNames(["en"], { type: "region" }); return (c: string) => dn.of(c) ?? c; } catch { return (c: string) => c; } })();
    const visitorGroups = <K extends string>(pick: (v: V) => K | null, limit = 10) => {
      const g = new Map<string, { visitors: Set<string>; sessions: Map<string, number> }>();
      for (const v of visits) {
        const k = pick(v);
        if (!k) continue;
        const e = g.get(k) ?? { visitors: new Set<string>(), sessions: new Map<string, number>() };
        e.visitors.add(v.visitor_id);
        e.sessions.set(v.session_id, (e.sessions.get(v.session_id) ?? 0) + v.seconds);
        g.set(k, e);
      }
      return [...g.entries()]
        .map(([key, e]) => ({ key, visitors: e.visitors.size, avgSeconds: e.sessions.size ? Math.round([...e.sessions.values()].reduce((a, b) => a + b, 0) / e.sessions.size) : 0 }))
        .sort((a, b) => b.visitors - a.visitors)
        .slice(0, limit);
    };
    const countries = visitorGroups((v) => v.country).map((r) => ({ code: r.key, name: countryName(r.key), visitors: r.visitors, avgSeconds: r.avgSeconds }));
    const states = visitorGroups((v) => (v.country === "IN" && v.region ? v.region : null)).map((r) => ({ name: r.key, visitors: r.visitors, avgSeconds: r.avgSeconds }));
    const cities = visitorGroups((v) => (v.city ? `${v.city}|${v.country ?? ""}` : null)).map((r) => { const [city, cc] = r.key.split("|"); return { name: city!, country: cc ? countryName(cc) : "", visitors: r.visitors, avgSeconds: r.avgSeconds }; });
    const pointMap = new Map<string, { lat: number; lon: number; visitors: Set<string>; city: string }>();
    for (const v of visits) {
      if (v.lat == null || v.lon == null) continue;
      const k = `${v.lat},${v.lon}`;
      const e = pointMap.get(k) ?? { lat: v.lat, lon: v.lon, visitors: new Set<string>(), city: v.city ?? "" };
      e.visitors.add(v.visitor_id);
      pointMap.set(k, e);
    }
    const points = [...pointMap.values()].map((p) => ({ lat: p.lat, lon: p.lon, visitors: p.visitors.size, city: p.city })).sort((a, b) => b.visitors - a.visitors).slice(0, 400);

    // Busiest hours (India time): page views by weekday and hour.
    const hours: number[][] = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    for (const v of visits) {
      const t = new Date(new Date(v.started_at).getTime() + 5.5 * 3_600_000);
      hours[(t.getUTCDay() + 6) % 7]![t.getUTCHours()]! += 1;
    }

    // Engagement: share of visits that lasted 30 seconds or more, and visitors who came on more than one day.
    const sessionSecs = new Map<string, number>();
    const visitorDays = new Map<string, Set<string>>();
    for (const v of visits) {
      sessionSecs.set(v.session_id, (sessionSecs.get(v.session_id) ?? 0) + v.seconds);
      const set = visitorDays.get(v.visitor_id) ?? new Set<string>();
      set.add(ist(v.started_at));
      visitorDays.set(v.visitor_id, set);
    }
    const engagedSessions = [...sessionSecs.values()].filter((s) => s >= 30).length;
    const returning = [...visitorDays.values()].filter((s) => s.size > 1).length;
    const allVisitors = visitorDays.size;
    const buyers = [...plans.values()].reduce((a, p) => a + p.purchases, 0);

    return {
      days: data.days,
      truncated: visits.length >= 50000,
      geo: { countries, states, cities, points, located: visits.filter((v) => v.country).length, total: visits.length },
      hours,
      browsers: count(visits, (v) => v.browser),
      systems: count(visits, (v) => v.os),
      engagement: { engagedRate: sessionSecs.size ? engagedSessions / sessionSecs.size : 0, returningRate: allVisitors ? returning / allVisitors : 0, returning, visitors: allVisitors },
      funnel: { landing: summarise(visits.filter((v) => v.site === "landing")).visitors, app: summarise(visits.filter((v) => v.site === "app")).visitors, signups: signupsRes.count ?? 0, buyers },
      total: summarise(visits),
      landing: summarise(visits.filter((v) => v.site === "landing")),
      app: summarise(visits.filter((v) => v.site === "app")),
      daily: [...daily.values()].map((d) => ({ date: d.date, landing: d.landing.size, app: d.app.size })),
      topPages: { landing: count(visits.filter((v) => v.site === "landing"), (v) => v.path), app: count(visits.filter((v) => v.site === "app"), (v) => v.path) },
      referrers: count(visits, (v) => v.referrer),
      devices: count(visits, (v) => v.device),
      plans: [...plans.values()].sort((a, b) => b.purchases - a.purchases),
      oneTimePasses: { count: passes.length, revenuePaise: passes.reduce((a, p) => a + (p.amount_paise ?? 0), 0) },
      firstVisitAt: visits.length ? visits[visits.length - 1]!.started_at : null,
    };
  });
