import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getLeads, addLead, updateLead } from "@/lib/leads.functions";

const SOURCES = [
  ["whatsapp", "WhatsApp"], ["website", "Website"], ["instagram", "Instagram"], ["facebook", "Facebook"], ["linkedin", "LinkedIn"], ["walk_in", "Walk-in"], ["other", "Other"],
] as const;

/** Enquiries and sales that came from your content. LOVIZA learns which posts bring paying customers from this log. */
export function LeadsCard({ brandId }: { brandId: string | null }) {
  const qc = useQueryClient();
  const key = ["leads", brandId ?? "single"];
  const q = useQuery({ queryKey: key, queryFn: () => getLeads({ data: { brandId } }) });
  const [source, setSource] = useState<(typeof SOURCES)[number][0]>("whatsapp");
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="text-sm font-semibold">Enquiries and sales</h2>
      <p className="mb-3 text-xs text-muted-foreground">Log each enquiry you get and mark it won with the amount. LOVIZA uses this to learn which content brings paying customers.</p>
      {d ? (
        <p className="mb-3 text-sm">
          <span className="font-semibold">{d.open}</span> open · <span className="font-semibold">{d.won}</span> won · <span className="font-semibold">₹{d.revenue.toLocaleString("en-IN")}</span> won so far
        </p>
      ) : null}
      <div className="mb-3 flex gap-2">
        <select className="rounded-md border bg-background px-2 py-1 text-sm" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
          {SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button disabled={busy} className="rounded-md bg-primary px-3 py-1 text-sm text-primary-foreground disabled:opacity-60" onClick={async () => { setBusy(true); try { await addLead({ data: { brandId, source } }); await refresh(); } finally { setBusy(false); } }}>
          Add enquiry
        </button>
      </div>
      <ul className="space-y-2">
        {(d?.leads ?? []).slice(0, 15).map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
            <span>{SOURCES.find((s) => s[0] === l.source)?.[1] ?? l.source} · {new Date(l.created_at).toLocaleDateString("en-IN")} · <b>{l.status}</b>{l.status === "won" && l.value_inr ? ` · ₹${Number(l.value_inr).toLocaleString("en-IN")}` : ""}</span>
            <span className="flex gap-1">
              {l.status !== "contacted" && l.status !== "won" ? <button className="rounded border px-2 py-0.5 text-xs" onClick={async () => { await updateLead({ data: { id: l.id, status: "contacted" } }); await refresh(); }}>Contacted</button> : null}
              {l.status !== "won" ? <button className="rounded border px-2 py-0.5 text-xs" onClick={async () => { const v = window.prompt("Sale amount in ₹ (leave empty if unknown)"); if (v === null) return; const n = Number(v.replace(/[^\d.]/g, "")); await updateLead({ data: { id: l.id, status: "won", valueInr: Number.isFinite(n) && v.trim() ? n : null } }); await refresh(); }}>Won</button> : null}
              {l.status !== "lost" && l.status !== "won" ? <button className="rounded border px-2 py-0.5 text-xs" onClick={async () => { await updateLead({ data: { id: l.id, status: "lost" } }); await refresh(); }}>Lost</button> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
