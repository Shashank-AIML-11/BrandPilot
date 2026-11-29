import { createHmac, timingSafeEqual } from "node:crypto";
import { AFFILIATE_MIN_PAYOUT_PAISE } from "@/lib/affiliate.shared";

// Server-only. Pays affiliates automatically through RazorpayX Payouts.
//
// Environment variables (Vercel):
//   RAZORPAYX_ACCOUNT_NUMBER   the RazorpayX account number the money is paid from (required)
//   RAZORPAYX_KEY_ID / RAZORPAYX_KEY_SECRET   API keys; if missing, RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are used
//   RAZORPAYX_WEBHOOK_SECRET   secret of the RazorpayX webhook (falls back to RAZORPAY_WEBHOOK_SECRET)

const API_BASE = "https://api.razorpay.com/v1";
const MAX_PER_RUN = 50;

type Row = Record<string, unknown>;

function cfg() {
  const keyId = process.env["RAZORPAYX_KEY_ID"] || process.env["RAZORPAY_KEY_ID"];
  const keySecret = process.env["RAZORPAYX_KEY_SECRET"] || process.env["RAZORPAY_KEY_SECRET"];
  const account = process.env["RAZORPAYX_ACCOUNT_NUMBER"];
  if (!keyId || !keySecret || !account) return null;
  return { keyId, keySecret, account };
}

export function payoutsConfigured(): boolean {
  return cfg() !== null;
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
  /** A clear "no" from RazorpayX (bad details, no balance...). Anything else may have gone through. */
  get definite() {
    return this.status >= 400 && this.status < 500 && this.status !== 429 && this.status !== 408;
  }
}

async function rx<T>(path: string, init?: RequestInit & { idempotency?: string }): Promise<T> {
  const c = cfg();
  if (!c)
    throw new Error("RazorpayX is not set up (missing RAZORPAYX_ACCOUNT_NUMBER or API keys).");
  const auth = Buffer.from(`${c.keyId}:${c.keySecret}`).toString("base64");
  const { idempotency, ...rest } = init ?? {};
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
        ...(idempotency ? { "X-Payout-Idempotency": idempotency } : {}),
      },
    });
  } catch (e) {
    throw new ApiError(e instanceof Error ? e.message : "network error", 0);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = json["error"] as { description?: string } | undefined;
    throw new ApiError(err?.description || `RazorpayX request failed [${res.status}]`, res.status);
  }
  return json as T;
}

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { untyped } = await import("@/lib/untyped-db.server");
  return untyped(supabaseAdmin);
}

async function resolve(
  payoutId: string,
  result: "paid" | "failed",
  reference: string | null,
  note: string | null,
) {
  const d = await db();
  const { error } = await d.rpc("resolve_affiliate_payout", {
    p_payout: payoutId,
    p_result: result,
    p_reference: reference,
    p_note: note,
  });
  if (error) throw new Error(error.message);
}

/** RazorpayX contact + fund account for an affiliate, created once and remembered. */
async function ensureFundAccount(userId: string): Promise<string> {
  const d = await db();
  const { data } = await d
    .from("affiliate_payout_details")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  const det = data as Row | null;
  if (!det) throw new Error("No payout details saved.");
  if (det["rzpx_fund_account_id"]) return det["rzpx_fund_account_id"] as string;

  const { data: prof } = await d.from("profiles").select("email").eq("id", userId).maybeSingle();
  const email = ((prof as Row | null)?.["email"] as string | undefined) || undefined;
  const name = String(det["account_name"] ?? "Affiliate").slice(0, 50);

  let contactId = (det["rzpx_contact_id"] as string | null) ?? null;
  if (!contactId) {
    const contact = await rx<{ id: string }>("/contacts", {
      method: "POST",
      body: JSON.stringify({
        name,
        ...(email ? { email } : {}),
        type: "vendor",
        reference_id: userId,
      }),
    });
    contactId = contact.id;
  }
  const body =
    det["method"] === "upi"
      ? { contact_id: contactId, account_type: "vpa", vpa: { address: det["upi_id"] } }
      : {
          contact_id: contactId,
          account_type: "bank_account",
          bank_account: { name, ifsc: det["ifsc"], account_number: det["bank_account"] },
        };
  const fund = await rx<{ id: string }>("/fund_accounts", {
    method: "POST",
    body: JSON.stringify(body),
  });
  await d
    .from("affiliate_payout_details")
    .update({ rzpx_contact_id: contactId, rzpx_fund_account_id: fund.id })
    .eq("user_id", userId);
  return fund.id;
}

interface RxPayout {
  id: string;
  status: string;
  utr?: string | null;
  failure_reason?: string | null;
  status_details?: { description?: string | null } | null;
}

/** Applies what RazorpayX says about a payout to our records. */
async function applyRxStatus(payoutId: string, rp: RxPayout) {
  const d = await db();
  const reason =
    rp.failure_reason || rp.status_details?.description || `RazorpayX status: ${rp.status}`;
  switch (rp.status) {
    case "processed":
      await resolve(payoutId, "paid", rp.utr || rp.id, null);
      return "paid";
    case "failed":
    case "rejected":
    case "cancelled":
    case "reversed":
      await resolve(payoutId, "failed", null, reason);
      return "failed";
    default:
      // queued / pending / processing: money is on its way, the webhook or the next run closes it.
      await d
        .from("affiliate_payouts")
        .update({ rzpx_payout_id: rp.id, status: "processing" })
        .eq("id", payoutId)
        .in("status", ["requested", "processing"]);
      return "processing";
  }
}

/**
 * Sends one requested payout. Safe to call twice: the payout id is the idempotency key, so
 * RazorpayX never pays the same payout two times.
 */
export async function sendPayout(
  payoutId: string,
): Promise<"paid" | "processing" | "failed" | "skipped"> {
  if (!payoutsConfigured()) return "skipped";
  const d = await db();
  const { data } = await d.from("affiliate_payouts").select("*").eq("id", payoutId).maybeSingle();
  const p = data as Row | null;
  if (!p || (p["status"] !== "requested" && p["status"] !== "processing")) return "skipped";

  try {
    const fundAccountId = await ensureFundAccount(p["user_id"] as string);
    const method = (p["details"] as Row | null)?.["method"];
    const rp = await rx<RxPayout>("/payouts", {
      method: "POST",
      idempotency: payoutId,
      body: JSON.stringify({
        account_number: cfg()!.account,
        fund_account_id: fundAccountId,
        amount: p["amount_paise"],
        currency: "INR",
        mode: method === "upi" ? "UPI" : "IMPS",
        purpose: "payout",
        queue_if_low_balance: false,
        reference_id: payoutId,
        narration: "LOVIZA referral payout",
      }),
    });
    await d
      .from("affiliate_payouts")
      .update({ sent_at: new Date().toISOString() })
      .eq("id", payoutId);
    return (await applyRxStatus(payoutId, rp)) as "paid" | "processing" | "failed";
  } catch (e) {
    const msg = e instanceof Error ? e.message : "payout failed";
    if (e instanceof ApiError && !e.definite) {
      // Unknown outcome (network / server error): keep it processing, the next run retries safely.
      await d
        .from("affiliate_payouts")
        .update({ status: "processing", failure_reason: msg })
        .eq("id", payoutId)
        .in("status", ["requested", "processing"]);
      return "processing";
    }
    // A definite refusal (bad UPI id, not enough balance...). The money goes back to the affiliate's balance.
    await resolve(payoutId, "failed", null, msg);
    return "failed";
  }
}

/** Checks payouts that are still in flight, in case a webhook never arrived. */
async function reconcile() {
  const d = await db();
  const { data } = await d
    .from("affiliate_payouts")
    .select("id, rzpx_payout_id")
    .eq("status", "processing")
    .limit(MAX_PER_RUN);
  let closed = 0;
  for (const r of (data as Row[] | null) ?? []) {
    try {
      if (r["rzpx_payout_id"]) {
        const rp = await rx<RxPayout>(`/payouts/${r["rzpx_payout_id"] as string}`);
        const outcome = await applyRxStatus(r["id"] as string, rp);
        if (outcome !== "processing") closed++;
      } else {
        const outcome = await sendPayout(r["id"] as string);
        if (outcome === "paid" || outcome === "failed") closed++;
      }
    } catch (e) {
      console.error("[payouts] reconcile", r["id"], e);
    }
  }
  return closed;
}

/**
 * The daily job: pay everyone whose released balance (after the 10-day hold) has reached the minimum,
 * and finish anything still in flight. Nobody has to press a button or be paid by hand.
 */
export async function runAutomaticPayouts() {
  if (!payoutsConfigured()) return { configured: false as const };
  const d = await db();
  const reconciled = await reconcile();

  // Payouts waiting to be sent (e.g. requested by the affiliate while RazorpayX was unreachable).
  let sent = 0;
  const { data: waiting } = await d
    .from("affiliate_payouts")
    .select("id")
    .eq("status", "requested")
    .limit(MAX_PER_RUN);
  for (const w of (waiting as Row[] | null) ?? []) {
    const r = await sendPayout(w["id"] as string);
    if (r !== "skipped") sent++;
  }

  // New payouts for everyone who has reached the minimum.
  const { data: due } = await d
    .from("affiliate_commissions")
    .select("referrer_id, commission_paise")
    .eq("status", "approved")
    .is("payout_id", null)
    .lte("available_at", new Date().toISOString())
    .limit(20000);
  const totals = new Map<string, number>();
  for (const r of (due as Row[] | null) ?? []) {
    const id = r["referrer_id"] as string;
    totals.set(id, (totals.get(id) ?? 0) + (r["commission_paise"] as number));
  }

  let created = 0;
  let skipped = 0;
  for (const [userId, total] of totals) {
    if (created >= MAX_PER_RUN) break;
    if (total < AFFILIATE_MIN_PAYOUT_PAISE) continue;
    const { data: det } = await d
      .from("affiliate_payout_details")
      .select("updated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (!det) {
      skipped++;
      continue;
    }
    // If their last payout failed, wait until they fix their details (saving new details clears this).
    const { data: last } = await d
      .from("affiliate_payouts")
      .select("status, settled_at")
      .eq("user_id", userId)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const l = last as Row | null;
    if (
      l?.["status"] === "failed" &&
      Date.parse(String((det as Row)["updated_at"])) <= Date.parse(String(l["settled_at"] ?? 0))
    ) {
      skipped++;
      continue;
    }
    const { data: r, error } = await d.rpc("request_affiliate_payout", {
      p_user: userId,
      p_min_paise: AFFILIATE_MIN_PAYOUT_PAISE,
    });
    if (error) {
      console.error("[payouts] request", userId, error.message);
      continue;
    }
    created++;
    await sendPayout((r as { payout_id: string }).payout_id);
  }
  return { configured: true as const, reconciled, sent, created, skipped };
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

export function verifyPayoutWebhook(rawBody: string, signature: string | null): boolean {
  const secret = process.env["RAZORPAYX_WEBHOOK_SECRET"] || process.env["RAZORPAY_WEBHOOK_SECRET"];
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handlePayoutEvent(body: {
  event?: string;
  payload?: { payout?: { entity?: RxPayout & { reference_id?: string } } };
}) {
  if (!body.event?.startsWith("payout.")) return;
  const entity = body.payload?.payout?.entity;
  const payoutId = entity?.reference_id;
  if (!entity || !payoutId) return;
  const d = await db();
  const { data } = await d.from("affiliate_payouts").select("id").eq("id", payoutId).maybeSingle();
  if (!data) return; // not one of ours
  await applyRxStatus(payoutId, entity);
}
