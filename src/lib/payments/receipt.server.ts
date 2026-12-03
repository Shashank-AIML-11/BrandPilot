import { untyped } from "@/lib/untyped-db.server";

const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "-";

const PLAN_NAMES: Record<string, string> = { starter: "Starter", growth: "Growth", scale: "Scale" };

/**
 * Emails the customer their bill after a payment is applied for the first time.
 * Never throws: a mail problem must not undo or delay the customer's plan.
 * kind "plan" reads plan_orders; "one-time" reads one_time_passes.
 */
export async function sendPaymentReceipt(kind: "plan" | "one-time", orderId: string, paymentId: string): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = untyped(supabaseAdmin);
    const table = kind === "plan" ? "plan_orders" : "one_time_passes";
    const { data: o } = await db.from(table).select("*").eq("razorpay_order_id", orderId).maybeSingle();
    if (!o) return;
    const { data: u } = await supabaseAdmin.auth.admin.getUserById(String(o.user_id));
    const email = u?.user?.email;
    if (!email) return;
    const { data: profile } = await db.from("profiles").select("full_name").eq("id", o.user_id).maybeSingle();
    const { paymentReceiptEmail, sendEmail } = await import("@/lib/email.server");
    const message = paymentReceiptEmail({
      name: profile?.full_name ?? null,
      planName: kind === "plan" ? PLAN_NAMES[String(o.plan)] ?? String(o.plan) : "One-time week pass",
      cycle: kind === "plan" ? String(o.billing_cycle ?? "monthly") : "one-time",
      amountInr: Number(o.amount_paise) / 100,
      listAmountInr: kind === "plan" && o.list_amount_paise ? Number(o.list_amount_paise) / 100 : null,
      discountPercent: kind === "plan" && o.discount_percent ? Number(o.discount_percent) : null,
      orderId,
      paymentId,
      paidOn: fmt(o.paid_at ?? new Date().toISOString()),
      validUntil: fmt(kind === "plan" ? o.period_end : o.expires_at),
    });
    const sent = await sendEmail({ to: email, ...message });
    if (!sent.ok) console.error("[receipt] bill email failed", orderId, sent.error);
  } catch (err) {
    console.error("[receipt] could not send bill", orderId, err);
  }
}
