import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSiteAnalytics } from "@/lib/admin.functions";
import { INDIA_MASK, WORLD_MASK } from "@/lib/geo-masks";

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


type Mask = { lon0: number; lon1: number; lat0: number; lat1: number; step: number; rows: string[] };
type Pt = { lat: number; lon: number; visitors: number; city: string };

/** Dot-matrix map: land as faint dots, one glowing bubble per place visitors came from. */
function DotMap({ mask, points, title }: { mask: Mask; points: Pt[]; title: string }) {
  const cols = mask.rows[0]!.length;
  const rows = mask.rows.length;
  const cell = 10;
  const W = cols * cell;
  const H = rows * cell;
  const x = (lon: number) => ((lon - mask.lon0) / (mask.lon1 - mask.lon0)) * W;
  const y = (lat: number) => ((mask.lat1 - lat) / (mask.lat1 - mask.lat0)) * H;
  const inside = points.filter((p) => p.lon >= mask.lon0 && p.lon <= mask.lon1 && p.lat >= mask.lat0 && p.lat <= mask.lat1);
  const max = Math.max(1, ...inside.map((p) => p.visitors));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
      <defs>
        <radialGradient id={`glow-${title}`}>
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0.15" />
        </radialGradient>
      </defs>
      {mask.rows.flatMap((r, ri) =>
        [...r].map((c, ci) => (c === "1" ? <circle key={`${ri}-${ci}`} cx={ci * cell + cell / 2} cy={ri * cell + cell / 2} r={cell * 0.22} className="fill-muted-foreground/30" /> : null)),
      )}
      {inside.map((p) => {
        const r = cell * (0.9 + 2.6 * Math.sqrt(p.visitors / max)) * (mask === INDIA_MASK ? 1.6 : 1);
        return (
          <circle key={`${p.lat},${p.lon}`} cx={x(p.lon)} cy={y(p.lat)} r={r} fill={`url(#glow-${title})`} stroke="#22d3ee" strokeOpacity="0.6" strokeWidth={2}>
            <title>{`${p.city || "Unknown place"}: ${p.visitors} visitor${p.visitors === 1 ? "" : "s"}`}</title>
          </circle>
        );
      })}
    </svg>
  );
}

function BarList({ title, rows, unit = "visitors", sub }: { title: string; rows: Array<{ name: string; value: number; note?: string }>; unit?: string; sub?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {rows.map((r) => (
            <li key={r.name}>
              <div className="flex justify-between gap-3"><span className="truncate">{r.name}</span><span className="text-muted-foreground">{r.value} {unit}{r.note ? ` · ${r.note}` : ""}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-gradient-to-r from-cyan-400 to-violet-500" style={{ width: `${Math.max(4, (r.value / max) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function HourHeat({ hours }: { hours: number[][] }) {
  const max = Math.max(1, ...hours.flat());
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-medium">Busiest hours</h3>
      <p className="mb-3 text-xs text-muted-foreground">Page views by weekday and hour, India time. Darker means busier.</p>
      <div className="overflow-x-auto">
        <div className="min-w-[560px]">
          {hours.map((row, d) => (
            <div key={DAYS[d]} className="flex items-center gap-1 py-0.5">
              <span className="w-8 text-xs text-muted-foreground">{DAYS[d]}</span>
              {row.map((n, h) => (
                <div key={h} title={`${DAYS[d]} ${String(h).padStart(2, "0")}:00 · ${n} views`} className="h-4 flex-1 rounded-sm" style={{ background: n ? `rgba(34,211,238,${0.15 + 0.85 * (n / max)})` : "hsl(var(--muted))" }} />
              ))}
            </div>
          ))}
          <div className="ml-9 mt-1 flex justify-between text-[10px] text-muted-foreground"><span>12am</span><span>6am</span><span>12pm</span><span>6pm</span><span>11pm</span></div>
        </div>
      </div>
    </div>
  );
}

function Funnel({ steps }: { steps: Array<{ label: string; value: number }> }) {
  const top = Math.max(1, steps[0]?.value ?? 1);
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-medium">From visit to paying customer</h3>
      <p className="mb-3 text-xs text-muted-foreground">Visitors on the landing page, visitors in the app, new sign-ups, and paid purchases in this period.</p>
      <ul className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.label}>
            <div className="flex justify-between text-sm"><span>{s.label}</span><span className="text-muted-foreground">{s.value}{i > 0 && steps[i - 1]!.value > 0 ? ` · ${Math.round((s.value / steps[i - 1]!.value) * 100)}% of the step above` : ""}</span></div>
            <div className="mt-1 h-3 rounded bg-muted"><div className="h-3 rounded bg-gradient-to-r from-cyan-400 to-violet-500" style={{ width: `${Math.max(2, (s.value / top) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>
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
          Counted from the day tracking went live{d.firstVisitAt ? ` (first visit ${new Date(d.firstVisitAt).toLocaleDateString("en-IN")})` : ""}. No cookies, no IP addresses. Location is city level only.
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


      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Engaged visits" value={`${Math.round(d.engagement.engagedRate * 100)}%`} hint="stayed 30 seconds or more" />
        <Tile label="Returning visitors" value={`${Math.round(d.engagement.returningRate * 100)}%`} hint={`${d.engagement.returning} of ${d.engagement.visitors} came on more than one day`} />
        <Tile label="New sign-ups" value={String(d.funnel.signups)} hint="accounts created in this period" />
        <Tile label="Paid purchases" value={String(d.funnel.buyers)} hint="plans bought in this period" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-lg border border-border bg-card p-4 lg:col-span-3">
          <h3 className="text-sm font-medium">Where visitors are</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            {d.geo.total === 0 ? "No visits yet." : `${d.geo.located} of ${d.geo.total} page views have a location. Visits before location tracking was added have none.`}
          </p>
          <DotMap mask={WORLD_MASK} points={d.geo.points} title="world" />
        </div>
        <div className="rounded-lg border border-border bg-card p-4 lg:col-span-2">
          <h3 className="text-sm font-medium">India</h3>
          <p className="mb-2 text-xs text-muted-foreground">Each bubble is a city area; bigger means more visitors.</p>
          <DotMap mask={INDIA_MASK} points={d.geo.points} title="india" />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <BarList title="Top countries" rows={d.geo.countries.map((c) => ({ name: c.name, value: c.visitors, note: `${mmss(c.avgSeconds)} per visit` }))} />
        <BarList title="Top states in India" rows={d.geo.states.map((c) => ({ name: c.name, value: c.visitors, note: `${mmss(c.avgSeconds)} per visit` }))} />
        <BarList title="Top cities" rows={d.geo.cities.map((c) => ({ name: c.country ? `${c.name}, ${c.country}` : c.name, value: c.visitors, note: `${mmss(c.avgSeconds)} per visit` }))} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Funnel steps={[{ label: "loviza.click visitors", value: d.funnel.landing }, { label: "app.loviza.click visitors", value: d.funnel.app }, { label: "New sign-ups", value: d.funnel.signups }, { label: "Paid purchases", value: d.funnel.buyers }]} />
        <HourHeat hours={d.hours} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <BarList title="Browsers" unit="views" rows={d.browsers.map((b) => ({ name: b.name, value: b.views }))} />
        <BarList title="Operating systems" unit="views" rows={d.systems.map((b) => ({ name: b.name, value: b.views }))} />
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
