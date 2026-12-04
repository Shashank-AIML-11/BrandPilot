import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Production has no spending caps, so this is the safety net: once a day it adds up the last 24 hours of paid calls
 * (ai_usage.cost_usd) and emails admin@loviza.click when the total passes DAILY_SPEND_ALERT_USD (default 25).
 * It never blocks anything. Set DAILY_SPEND_ALERT_USD=off to stop the emails.
 */
export async function checkSpendAlert(admin: SupabaseClient): Promise<{ checked: boolean; totalUsd: number; alerted: boolean }> {
  const raw = (process.env["DAILY_SPEND_ALERT_USD"] ?? "25").trim().toLowerCase();
  if (raw === "off") return { checked: false, totalUsd: 0, alerted: false };
  const limit = Number.parseFloat(raw);
  const threshold = Number.isFinite(limit) && limit > 0 ? limit : 25;
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data, error } = await admin.from("ai_usage").select("kind, cost_usd").gte("created_at", since).limit(50000);
  if (error) {
    console.error("[spend-alert]", error.message);
    return { checked: false, totalUsd: 0, alerted: false };
  }
  const byKind = new Map<string, number>();
  let total = 0;
  for (const r of (data ?? []) as Array<{ kind: string; cost_usd: number | null }>) {
    const c = Number(r.cost_usd ?? 0);
    total += c;
    byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + c);
  }
  if (total < threshold) return { checked: true, totalUsd: total, alerted: false };

  const rows = [...byKind.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const { sendEmail } = await import("@/lib/email.server");
  const lines = rows.map(([k, v]) => `${k.replace(/_/g, " ")}: $${v.toFixed(2)}`);
  const env = process.env["VERCEL_ENV"] ?? "unknown";
  await sendEmail({
    to: "admin@loviza.click",
    subject: `LOVIZA spend alert: $${total.toFixed(2)} in the last 24 hours (${env})`,
    text: `Paid API calls cost $${total.toFixed(2)} in the last 24 hours, above your alert level of $${threshold}.\n\n${lines.join("\n")}\n\nSee Admin Portal > Costs. Change the level with DAILY_SPEND_ALERT_USD in Vercel.`,
    html: `<p>Paid API calls cost <b>$${total.toFixed(2)}</b> in the last 24 hours, above your alert level of $${threshold}.</p><ul>${lines.map((l) => `<li>${l}</li>`).join("")}</ul><p>See Admin Portal &gt; Costs. Change the level with <code>DAILY_SPEND_ALERT_USD</code> in Vercel.</p>`,
  });
  return { checked: true, totalUsd: total, alerted: true };
}
