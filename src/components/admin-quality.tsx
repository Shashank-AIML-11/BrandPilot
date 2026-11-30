import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { getQualityStats } from "@/lib/admin.functions";

/** Admin > Brain: how the editor step scored the content generated in the last eight weeks. */
export function AdminQuality() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-quality-stats"],
    queryFn: () => getQualityStats(),
    staleTime: 60_000,
  });

  return (
    <div className="surface mb-4 space-y-3 p-5">
      <div>
        <h2 className="flex items-center gap-2 font-semibold">
          <Gauge className="h-4 w-4" /> Content quality (last 8 weeks)
        </h2>
        <p className="text-xs text-muted-foreground">
          Every piece is scored out of 10 by the editor step, and pieces below 7 are rewritten. A rewrite is dropped if
          it scores lower than the original.
        </p>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load quality scores."}</p>
      ) : !data || data.total.scored === 0 ? (
        <p className="text-sm text-muted-foreground">No scored content yet. Generate a week of content and it appears here.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-4 font-medium">Week starting</th>
                <th className="py-1 pr-4 font-medium">Pieces scored</th>
                <th className="py-1 pr-4 font-medium">Average score</th>
                <th className="py-1 pr-4 font-medium">At or above 7</th>
                <th className="py-1 pr-4 font-medium">Rewritten</th>
                <th className="py-1 pr-4 font-medium">Rewrites dropped</th>
                <th className="py-1 font-medium">Claims left</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...data.weeks, { ...data.total, weekStart: "All 8 weeks" }].map((w, i, list) => (
                <tr key={w.weekStart} className={i === list.length - 1 ? "font-semibold" : ""}>
                  <td className="py-1.5 pr-4">{w.weekStart}</td>
                  <td className="py-1.5 pr-4">{w.scored}</td>
                  <td className="py-1.5 pr-4">{w.avgScore ?? "-"}</td>
                  <td className="py-1.5 pr-4">{w.passPct}%</td>
                  <td className="py-1.5 pr-4">{w.rewrittenPct}%</td>
                  <td className="py-1.5 pr-4">{w.dropped}</td>
                  <td className="py-1.5">{w.claimsLeft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
