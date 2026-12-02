import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { getApiCosts } from "@/lib/admin.functions";

const usd = (n: number) => `$${n.toFixed(n < 10 ? 2 : 1)}`;

/** Estimated spend per brand on paid APIs: last 7 days, last 30 days and all time. */
export function AdminApiCosts() {
  const load = useServerFn(getApiCosts);
  const { data, isFetching } = useQuery({ queryKey: ["admin-api-costs"], queryFn: () => load() });
  if (!data) return <Loader2 className="h-4 w-4 animate-spin" />;
  const provs = Object.entries(data.providers).sort((a, b) => b[1] - a[1]);
  return (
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
  );
}
