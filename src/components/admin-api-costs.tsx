import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { getApiCosts, getCostSeries } from "@/lib/admin.functions";

const usd = (n: number) => `$${n.toFixed(n < 10 ? 2 : 1)}`;

/** Estimated spend per brand on paid APIs: last 7 days, last 30 days and all time. */
const COLORS: Record<string, string> = {
  "fal (images)": "#38bdf8", "fal (video)": "#a78bfa", Shotstack: "#f59e0b", HeyGen: "#f43f5e", "Text AI": "#34d399", "Stock (free)": "#94a3b8",
};
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Daily consumption for one brand (or all): a day-by-API table, a line graph of the daily total and a stacked bar graph per API. */
function DailyCosts() {
  const load = useServerFn(getCostSeries);
  const [brandId, setBrandId] = useState("");
  const [days, setDays] = useState(30);
  const [mode, setMode] = useState<"cost" | "calls">("cost");
  const { data, isFetching } = useQuery({ queryKey: ["admin-cost-series", brandId, days], queryFn: () => load({ data: { brandId: brandId || null, days } }) });
  if (!data) return <Loader2 className="h-4 w-4 animate-spin" />;
  const src = mode === "cost" ? data.cost : data.calls;
  const val = (api: string, d: string) => src[api]?.[d] ?? 0;
  const fmt = (n: number) => (mode === "cost" ? (n === 0 ? "-" : n.toFixed(2)) : n === 0 ? "-" : String(n));
  const rows = data.days.map((d) => {
    const row: Record<string, number | string> = { day: shortDay(d), total: 0 };
    for (const a of data.apis) { const v = val(a, d); row[a] = Math.round(v * 1000) / 1000; row["total"] = (row["total"] as number) + v; }
    row["total"] = Math.round((row["total"] as number) * 1000) / 1000;
    return row;
  });
  const apiTotal = (a: string) => data.days.reduce((t, d) => t + val(a, d), 0);
  const grand = data.apis.reduce((t, a) => t + apiTotal(a), 0);
  const unit = mode === "cost" ? "$" : "";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select className="h-9 rounded-md border bg-background px-3 text-sm" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Brand">
          <option value="">All brands</option>
          {data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select className="h-9 rounded-md border bg-background px-3 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Range">
          {[7, 14, 30, 90].map((n) => <option key={n} value={n}>Last {n} days</option>)}
        </select>
        <select className="h-9 rounded-md border bg-background px-3 text-sm" value={mode} onChange={(e) => setMode(e.target.value as "cost" | "calls")} aria-label="Show">
          <option value="cost">Dollars</option>
          <option value="calls">Number of calls</option>
        </select>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
        <span className="text-sm text-muted-foreground">Total in range: <b>{mode === "cost" ? `$${grand.toFixed(2)}` : grand}</b>. Days follow Indian time.</span>
      </div>
      {brandId === "" && <p className="text-xs text-muted-foreground">Per-brand figures start from calls made after cost tracking was added; earlier calls count only under All brands.</p>}
      <div className="surface overflow-x-auto p-4">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th className="sticky left-0 bg-card py-2 pr-3 text-left">API</th>
              {data.days.map((d) => <th key={d} className="px-2 text-right font-normal">{shortDay(d)}</th>)}
              <th className="pl-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.apis.map((a) => (
              <tr key={a} className="border-b">
                <td className="sticky left-0 bg-card py-1.5 pr-3 font-medium"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: COLORS[a] }} />{a}</td>
                {data.days.map((d) => <td key={d} className="px-2 text-right tabular-nums text-muted-foreground">{fmt(val(a, d))}</td>)}
                <td className="pl-3 text-right font-medium tabular-nums">{unit}{mode === "cost" ? apiTotal(a).toFixed(2) : apiTotal(a)}</td>
              </tr>
            ))}
            <tr>
              <td className="sticky left-0 bg-card py-1.5 pr-3 font-semibold">Total per day</td>
              {rows.map((r, i) => <td key={i} className="px-2 text-right font-semibold tabular-nums">{fmt(r["total"] as number)}</td>)}
              <td className="pl-3 text-right font-semibold tabular-nums">{unit}{mode === "cost" ? grand.toFixed(2) : grand}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="surface p-4">
        <p className="mb-2 text-sm font-semibold">Daily total {mode === "cost" ? "cost (USD)" : "calls"}</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 11 }} width={44} />
              <Tooltip />
              <Line type="monotone" dataKey="total" name="Total" stroke="#f59e0b" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="surface p-4">
        <p className="mb-2 text-sm font-semibold">Each API, day by day</p>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 11 }} width={44} />
              <Tooltip />
              <Legend />
              {data.apis.map((a) => <Bar key={a} dataKey={a} stackId="apis" fill={COLORS[a]} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

export function AdminApiCosts() {
  const load = useServerFn(getApiCosts);
  const { data, isFetching } = useQuery({ queryKey: ["admin-api-costs"], queryFn: () => load() });
  if (!data) return <Loader2 className="h-4 w-4 animate-spin" />;
  const provs = Object.entries(data.providers).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-6">
      <DailyCosts />
      <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Estimates from public list prices, recorded on every paid call{data.since ? ` since ${data.since.slice(0, 10)}` : ""}. Calls made before cost tracking began show under "Not linked to a brand". Your fal, HeyGen and Shotstack dashboards hold the real bill. {isFetching && "Refreshing…"}
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {([["Last 7 days", data.total.week], ["Last 30 days", data.total.month], ["All time", data.total.all]] as const).map(([label, v]) => (
          <div key={label} className="surface p-4">
            <p className="text-xs text-muted-foreground">{label} (all brands)</p>
            <p className="text-2xl font-semibold">{usd(v)}</p>
          </div>
        ))}
      </div>
      <div className="surface p-4">
        <p className="mb-2 text-sm font-semibold">By API (all time)</p>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {provs.map(([p, v]) => <span key={p}>{p}: <b>{usd(v)}</b></span>)}
        </div>
      </div>
      <div className="surface overflow-x-auto p-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3">Brand</th><th className="pr-3 text-right">7 days</th><th className="pr-3 text-right">30 days</th><th className="pr-3 text-right">All time</th><th className="pr-3 text-right">Paid calls</th><th>Biggest cost</th>
            </tr>
          </thead>
          <tbody>
            {data.brands.map((b) => {
              const top = Object.entries(b.byProvider).sort((x, y) => y[1] - x[1])[0];
              return (
                <tr key={b.id} className="border-b last:border-0">
                  <td className="py-2 pr-3">{b.name}</td>
                  <td className="pr-3 text-right">{usd(b.week)}</td>
                  <td className="pr-3 text-right">{usd(b.month)}</td>
                  <td className="pr-3 text-right font-medium">{usd(b.all)}</td>
                  <td className="pr-3 text-right">{b.calls}</td>
                  <td>{top ? `${top[0]} ${usd(top[1])}` : "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>
    </div>
  );
}
