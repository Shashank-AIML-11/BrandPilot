import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Is this signed-in user allowed into the app yet? (Used by the "waiting for approval" screen.) */
export const getApprovalStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { approvalRequired, isUserApproved, isUserDisabled } = await import("@/lib/approval.server");
    const required = approvalRequired();
    const disabled = await isUserDisabled(context.userId);
    return { required, disabled, approved: required ? await isUserApproved(context.userId) : true };
  });

async function assertAdminUser(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { untyped } = await import("@/lib/untyped-db.server");
  const { isRootEmail } = await import("@/lib/root-email");
  const { data: roles } = await untyped(supabaseAdmin).from("user_roles").select("role").eq("user_id", userId).in("role", ["admin", "root"]);
  if (((roles as unknown[]) ?? []).length > 0) return;
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (!isRootEmail(data?.user?.email)) throw new Error("Forbidden");
}

export interface PendingUser {
  id: string;
  email: string;
  fullName: string;
  createdAt: string;
}

/** People who signed in but have not been approved yet (admin only). */
export const listPendingApprovals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdminUser(context.userId);
    const { approvalRequired } = await import("@/lib/approval.server");
    const { isRootEmail } = await import("@/lib/root-email");
    if (!approvalRequired()) return { required: false as const, rows: [] as PendingUser[] };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const db = untyped(supabaseAdmin);
    const { data: approvedRows, error } = await db.from("profiles").select("id").not("approved_at", "is", null);
    if (error) throw new Error(error.message);
    const approvedIds = new Set(((approvedRows as Array<{ id: string }>) ?? []).map((r) => r.id));
    const { data: roleRows } = await db.from("user_roles").select("user_id").in("role", ["admin", "root"]);
    const staffIds = new Set(((roleRows as Array<{ user_id: string | null }>) ?? []).map((r) => r.user_id).filter(Boolean) as string[]);
    // Read from the sign-up list itself, so people with no profile row yet still show up.
    const rows: PendingUser[] = [];
    for (let page = 1; page <= 20; page++) {
      const { data: authPage } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
      const batch = authPage?.users ?? [];
      for (const u of batch) {
        if (approvedIds.has(u.id) || staffIds.has(u.id) || isRootEmail(u.email)) continue;
        const meta = (u.user_metadata ?? {}) as { full_name?: string; name?: string };
        rows.push({ id: u.id, email: u.email ?? "", fullName: meta.full_name ?? meta.name ?? "", createdAt: u.created_at });
      }
      if (batch.length < 1000) break;
    }
    rows.sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    return { required: true as const, rows };
  });

/** Approves one account: it can use the app from its next click. */
export const approveUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdminUser(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(data.userId);
    const { error } = await untyped(supabaseAdmin)
      .from("profiles")
      .upsert(
        {
          id: data.userId,
          email: authUser?.user?.email ?? "",
          approved_at: new Date().toISOString(),
          approved_by: context.userId,
        },
        { onConflict: "id" },
      );
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
