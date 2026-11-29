import { isRootEmail } from "@/lib/root-email";

/**
 * Access approval is enforced on the TEST site only: every Vercel deployment that is not production.
 * Override with REQUIRE_APPROVAL=true / false in the environment variables if ever needed.
 */
export function approvalRequired(): boolean {
  const flag = process.env["REQUIRE_APPROVAL"];
  if (flag === "true") return true;
  if (flag === "false") return false;
  const env = process.env["VERCEL_ENV"];
  return !!env && env !== "production";
}

const approvedCache = new Map<string, number>();
const CACHE_MS = 5 * 60 * 1000;

/** Approved = the admin approved the account, or it is the owner/an admin. Only "yes" is cached. */
export async function isUserApproved(userId: string): Promise<boolean> {
  if (!approvalRequired()) return true;
  const hit = approvedCache.get(userId);
  if (hit && hit > Date.now()) return true;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { untyped } = await import("@/lib/untyped-db.server");
  const db = untyped(supabaseAdmin);

  const { data: profile, error: profileError } = await db.from("profiles").select("email, approved_at").eq("id", userId).maybeSingle();
  if (profileError) {
    // The approval column is not in this database yet (SQL not run): do not lock everybody out, including the owner.
    console.error("[approval] profiles.approved_at could not be read, letting the user in:", profileError.message);
    return true;
  }
  const row = profile as { email?: string | null; approved_at?: string | null } | null;
  let ok = !!row?.approved_at;

  if (!ok) {
    let email = row?.email ?? null;
    if (!email) {
      const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
      email = data?.user?.email ?? null;
    }
    ok = isRootEmail(email);
  }
  if (!ok) {
    const { data: roles } = await db.from("user_roles").select("role").eq("user_id", userId).in("role", ["admin", "root"]);
    ok = ((roles as unknown[]) ?? []).length > 0;
  }
  if (ok) approvedCache.set(userId, Date.now() + CACHE_MS);
  return ok;
}

/** Suspended by the admin? Checked on every request (no cache) so a suspension takes effect at once, on every site. */
export async function isUserDisabled(userId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { untyped } = await import("@/lib/untyped-db.server");
  const { data, error } = await untyped(supabaseAdmin).from("profiles").select("disabled_at").eq("id", userId).maybeSingle();
  if (error) return false; // column not created yet: do not lock anybody out
  return !!(data as { disabled_at?: string | null } | null)?.disabled_at;
}
