import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSiteAnalytics } from "@/lib/admin.functions";

const RANGES = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
];

const mmss = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
const nice = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function PageList({ title, rows }: { title: string; rows: Array<{ name: string; views: number }> }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.name} className="flex justify-between gap-3">
              <span className="truncate">{r.name}</span>
              <span className="text-muted-foreground">{r.views}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Admin "Traffic" tab: visitors and time spent on loviza.click and app.loviza.click, plus which plans were bought. */
export function AdminSiteAnalytics() {
  const [days, setDays] = useState(30);
  const load = useServerFn(getSiteAnalytics);
  const q = useQuery({ queryKey: ["admin-site-analytics", days], queryFn: () => load({ data: { days } }), staleTime: 60_000 });

  if (q.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;
  if (q.error || !q.data) return <p className="text-sm text-destructive">Could not load traffic: {(q.error as Error | null)?.message}</p>;
  const d = q.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Counted from the day tracking went live{d.firstVisitAt ? ` (first visit ${new Date(d.firstVisitAt).toLocaleDateString("en-IN")})` : ""}. No cookies, no IP addresses.
        </p>
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            {RANGES.map((r) => <SelectItem key={r.days} value={String(r.days)}>{r.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Visitors, loviza.click" value={String(d.landing.visitors)} hint={`${d.landing.pageViews} page views`} />
        <Tile label="Visitors, app.loviza.click" value={String(d.app.visitors)} hint={`${d.app.pageViews} page views`} />
        <Tile label="Avg time per visit, loviza.click" value={mmss(d.landing.avgSessionSeconds)} hint={`${d.landing.sessions} visits`} />
        <Tile label="Avg time per visit, app.loviza.click" value={mmss(d.app.avgSessionSeconds)} hint={`${d.app.sessions} visits`} />
      </div>

      <div className="rounded-lg border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-medium">Visitors per day</h3>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.daily}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} fontSize={11} />
              <YAxis allowDecimals={false} fontSize={11} width={30} />
              <Tooltip />
              <Legend />
              <Bar dataKey="landing" name="loviza.click" fill="#38bdf8" radius={[3, 3, 0, 0]} />
              <Bar dataKey="app" name="app.loviza.click" fill="#a78bfa" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <PageList title="Top pages, loviza.click" rows={d.topPages.landing} />
        <PageList title="Top pages, app.loviza.click" rows={d.topPages.app} />
        <PageList title="Where visitors come from" rows={d.referrers} />
        <PageList title="Devices" rows={d.devices} />
      </div>

      <div className="rounded-lg border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-medium">Plans purchased ({RANGES.find((r) => r.days === days)?.label.toLowerCase()})</h3>
        {d.plans.length === 0 && d.oneTimePasses.count === 0 ? (
          <p className="text-sm text-muted-foreground">No paid purchases in this period.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow><TableHead>Plan</TableHead><TableHead>Billing</TableHead><TableHead className="text-right">Purchases</TableHead><TableHead className="text-right">Still active</TableHead><TableHead className="text-right">Revenue</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {d.plans.map((p) => (
                <TableRow key={`${p.plan}${p.period}`}>
                  <TableCell>{nice(p.plan)}</TableCell>
                  <TableCell>{nice(p.period || "-")}</TableCell>
                  <TableCell className="text-right">{p.purchases}</TableCell>
                  <TableCell className="text-right">{p.active}</TableCell>
                  <TableCell className="text-right">{rupees(p.revenueCents)}</TableCell>
                </TableRow>
              ))}
              {d.oneTimePasses.count > 0 && (
                <TableRow>
                  <TableCell>One-time pass</TableCell><TableCell>-</TableCell>
                  <TableCell className="text-right">{d.oneTimePasses.count}</TableCell><TableCell className="text-right">-</TableCell>
                  <TableCell className="text-right">{rupees(d.oneTimePasses.revenuePaise)}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </div>
      {d.truncated && <p className="text-xs text-muted-foreground">Showing the latest 50,000 page views only. Choose a shorter range for exact numbers.</p>}
    </div>
  );
}
