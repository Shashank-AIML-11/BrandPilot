import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink, Loader2, MapPin, MessageCircle, Phone, Search } from "lucide-react";
import { toast } from "sonner";
import { auditNewLeads, grantFreeWeek, listFreeWeeks, listLeads, rewriteNewMessages, searchLeads, updateLead, type LeadRow } from "@/lib/outreach.functions";
import { instagramSearchLink, whatsappLink, whatsappNumber, LEAD_STATUSES } from "@/lib/leads-score";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const LABEL: Record<string, string> = { new: "New", messaged: "Messaged", replied: "Replied", free_week: "Free week sent", paid: "Paid", skipped: "Skipped" };

/** Admin > Leads: find local businesses, read a ready message, send it yourself with one tap, track the result. */
export function AdminLeads() {
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState("1");
  const [hinglish, setHinglish] = useState(false);
  const [filter, setFilter] = useState<string>("all");

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-leads", filter],
    queryFn: () => listLeads({ data: { status: filter as "all" } }),
    staleTime: 10_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-leads"] });
  const counts = data?.counts ?? {};

  const search = useMutation({
    mutationFn: () => searchLeads({ data: { query, pages: Number(pages), hinglish } }),
    onSuccess: (r) => {
      toast.success(`${r.found} places found: ${r.added} new, ${r.existing} already in your list.`);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Search failed"),
  });
  const rewrite = useMutation({
    mutationFn: () => rewriteNewMessages({ data: { hinglish } }),
    onSuccess: (r) => {
      toast.success(`${r.rewritten} messages rewritten.`);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not rewrite"),
  });
  const audit = useMutation({
    mutationFn: () => auditNewLeads({ data: { hinglish } }),
    onSuccess: (r) => {
      toast.success(r.audited ? `${r.audited} leads audited, ${r.withFindings} have fixes to offer.` : "No new leads left to audit.");
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not audit"),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; status?: (typeof LEAD_STATUSES)[number]; note?: string; message?: string }) => updateLead({ data: v }),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  return (
    <div className="space-y-4">
      <FreeWeeks />
      <div className="surface space-y-3 p-5">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Search className="h-4 w-4" /> Find local businesses</h2>
          <p className="text-xs text-muted-foreground">
            Search Google Maps the way you would by hand, for example "cafes in Whitefield Bengaluru". Each search page (20 places) costs about 3 rupees.
            Messages are written for you but never sent automatically: you press the WhatsApp button and send them yourself.
          </p>
        </div>
        {data && !data.placesConfigured && (
          <p className="rounded-md border border-amber-400/60 p-2 text-sm">
            GOOGLE_PLACES_API_KEY is not set in Vercel yet, so search is switched off. Add it, redeploy, and reload this page.
          </p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Input className="min-w-64 flex-1" placeholder="boutiques in Indiranagar Bengaluru" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Select value={pages} onValueChange={setPages}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="1">20 places</SelectItem>
              <SelectItem value="2">40 places</SelectItem>
              <SelectItem value="3">60 places</SelectItem>
            </SelectContent>
          </Select>
          <Select value={hinglish ? "hi" : "en"} onValueChange={(v) => setHinglish(v === "hi")}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="en">English message</SelectItem>
              <SelectItem value="hi">Hinglish message</SelectItem>
            </SelectContent>
          </Select>
          <Button disabled={query.trim().length < 3 || search.isPending || data?.placesConfigured === false} onClick={() => search.mutate()}>
            {search.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />} Find
          </Button>
          <Button variant="outline" disabled={rewrite.isPending || !(counts["new"] ?? 0)} onClick={() => rewrite.mutate()} title="Writes new messages for every lead still marked New. Messages you edited by hand are replaced too.">
            {rewrite.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Rewrite messages for New leads
          </Button>
          <Button variant="outline" disabled={audit.isPending || !(counts["new"] ?? 0)} onClick={() => audit.mutate()} title="Checks the top 20 New leads that were not audited yet: Google listing and website. Writes the fixes below each lead and rewrites the message to offer them with the free week.">
            {audit.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Audit top 20 New leads
          </Button>
        </div>
      </div>

      <div className="surface flex flex-wrap items-center gap-x-5 gap-y-2 p-4 text-sm">
        <span><b>{data?.messagedThisWeek ?? 0}</b> messaged in the last 7 days</span>
        {LEAD_STATUSES.map((s) => (
          <button key={s} className={`rounded px-2 py-0.5 ${filter === s ? "bg-primary/15 font-medium" : "text-muted-foreground"}`} onClick={() => setFilter(filter === s ? "all" : s)}>
            {LABEL[s]} {counts[s] ?? 0}
          </button>
        ))}
        {filter !== "all" && <button className="text-xs underline" onClick={() => setFilter("all")}>Show all</button>}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load leads."}</p>
      ) : !data?.leads.length ? (
        <p className="text-sm text-muted-foreground">No leads yet. Run a search above.</p>
      ) : (
        <div className="space-y-3">
          {data.leads.map((l) => (
            <LeadCard key={l.id} lead={l} onSave={(v) => update.mutate({ id: l.id, ...v })} />
          ))}
        </div>
      )}
    </div>
  );
}

function LeadCard({ lead, onSave }: { lead: LeadRow; onSave: (v: { status?: (typeof LEAD_STATUSES)[number]; note?: string; message?: string }) => void }) {
  const [message, setMessage] = useState(lead.message);
  const [note, setNote] = useState(lead.note);
  const wa = whatsappLink(lead.phone, message);
  const mobile = whatsappNumber(lead.phone);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success("Message copied");
    } catch {
      toast.error("Could not copy");
    }
  };
  const markMessaged = () => {
    if (lead.status === "new") onSave({ status: "messaged" });
  };
  return (
    <div className="surface space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-medium">{lead.name} <span className="ml-1 rounded bg-primary/10 px-1.5 py-0.5 text-xs">fit {lead.score}/10</span></div>
          <div className="text-xs text-muted-foreground">
            {[lead.category, lead.rating ? `${lead.rating}★ (${lead.reviews ?? 0})` : null, lead.photos !== null ? `${lead.photos} photos` : null, lead.website ? "has website" : "no website"].filter(Boolean).join(" · ")}
          </div>
          <div className="text-xs text-muted-foreground">{lead.address}</div>
          {lead.phone && <div className="text-xs">{lead.phone}</div>}
        </div>
        <Select value={lead.status} onValueChange={(v) => onSave({ status: v as (typeof LEAD_STATUSES)[number] })}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>{LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{LABEL[s]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {lead.findings.length > 0 && (
        <div className="rounded-md bg-primary/5 p-2 text-xs">
          <div className="mb-1 font-medium">Quick fixes to share with the free week</div>
          <ul className="list-disc space-y-0.5 pl-4">{lead.findings.map((f) => <li key={f}>{f}</li>)}</ul>
          <button className="mt-1 underline" onClick={() => void navigator.clipboard.writeText(lead.findings.map((f, i) => `${i + 1}. ${f}`).join("\n")).then(() => toast.success("Fixes copied"))}>Copy fixes</button>
        </div>
      )}
      <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} onBlur={() => message !== lead.message && onSave({ message })} />
      <div className="flex flex-wrap gap-2">
        {wa ? (
          <Button asChild size="sm"><a href={wa} target="_blank" rel="noreferrer" onClick={markMessaged}><MessageCircle className="mr-1 h-4 w-4" /> WhatsApp</a></Button>
        ) : (
          <Button size="sm" variant="outline" disabled title={lead.phone ? "Landline: call instead" : "No phone number"}><MessageCircle className="mr-1 h-4 w-4" /> No WhatsApp</Button>
        )}
        {lead.phone && !mobile && <Button asChild size="sm" variant="outline"><a href={`tel:${lead.phone}`}><Phone className="mr-1 h-4 w-4" /> Call</a></Button>}
        <Button size="sm" variant="outline" onClick={copy}><Copy className="mr-1 h-4 w-4" /> Copy</Button>
        <Button asChild size="sm" variant="outline"><a href={instagramSearchLink(lead.name, lead.address)} target="_blank" rel="noreferrer" onClick={() => void copy()}><ExternalLink className="mr-1 h-4 w-4" /> Find on Instagram</a></Button>
        {lead.maps_url && <Button asChild size="sm" variant="outline"><a href={lead.maps_url} target="_blank" rel="noreferrer"><MapPin className="mr-1 h-4 w-4" /> Maps</a></Button>}
      </div>
      <Input placeholder="Note (what they said, when to follow up)" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== lead.note && onSave({ note })} />
    </div>
  );
}

const STATE_LABEL: Record<string, string> = { waiting: "Waiting for sign-up", signed_up: "Signed up", generated: "Week generated", expired: "Expired" };

/** Give a lead a free week: they sign up with this email, enter their website, and generate one week themselves. */
function FreeWeeks() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const { data } = useQuery({ queryKey: ["admin-free-weeks"], queryFn: () => listFreeWeeks(), staleTime: 10_000 });
  const grant = useMutation({
    mutationFn: () => grantFreeWeek({ data: { email, note: "" } }),
    onSuccess: async () => {
      const text = `Hi! Your free week is ready to unlock. Sign up at https://app.loviza.click with ${email.trim()}, enter your website in Brand Profile, and press Generate Content. It takes a few minutes. Tell me if you get stuck. Shashank, LOVIZA`;
      try {
        await navigator.clipboard.writeText(text);
        toast.success("Free week granted. The invitation message is copied, paste it into WhatsApp.");
      } catch {
        toast.success("Free week granted.");
      }
      setEmail("");
      qc.invalidateQueries({ queryKey: ["admin-free-weeks"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not grant"),
  });
  return (
    <div className="surface space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Free week for a lead</h2>
        <p className="text-xs text-muted-foreground">
          Enter the email they will sign up with. They get one free generation (one week of content, no autoposting), valid 30 days to start. One per email.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-64 flex-1" type="email" placeholder="owner@theirbusiness.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button disabled={!email.includes("@") || grant.isPending} onClick={() => grant.mutate()}>
          {grant.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Grant free week
        </Button>
      </div>
      {data && data.length > 0 && (
        <ul className="space-y-1 text-sm">
          {data.map((g) => (
            <li key={g.id} className="flex flex-wrap justify-between gap-2">
              <span>{g.email}</span>
              <span className="text-xs text-muted-foreground">{STATE_LABEL[g.state] ?? g.state}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
