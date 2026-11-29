import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Is this signed-in user allowed into the app yet? (Used by the "waiting for approval" screen.) */
export const getApprovalStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { approvalRequired, isUserApproved } = await import("@/lib/approval.server");
    const required = approvalRequired();
    return { required, approved: required ? await isUserApproved(context.userId) : true };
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
    if (!approvalRequired()) return { required: false as const, rows: [] as PendingUser[] };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { untyped } = await import("@/lib/untyped-db.server");
    const { data, error } = await untyped(supabaseAdmin)
      .from("profiles")
      .select("id, email, full_name, created_at")
      .is("approved_at", null)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const rows = ((data as Array<{ id: string; email: string; full_name: string | null; created_at: string }>) ?? []).map((r) => ({
      id: r.id,
      email: r.email,
      fullName: r.full_name ?? "",
      createdAt: r.created_at,
    }));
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
    const { error } = await untyped(supabaseAdmin)
      .from("profiles")
      .update({ approved_at: new Date().toISOString(), approved_by: context.userId })
      .eq("id", data.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
