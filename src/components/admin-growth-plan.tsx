import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getGrowthPlans } from "@/lib/admin.functions";

const STAGE_LABEL: Record<string, string> = { reach: "Reach", trust: "Trust", consider: "Consider", convert: "Convert" };
type Plan = {
  positioning?: string; audience?: string; where_to_reach?: string[];
  funnel?: Array<{ stage: string; message: string }>;
  weeks?: Array<{ theme: string; goal: string; topics: Array<{ stage: string; topic: string }> }>;
};
type Assessment = { stage?: string; stageNote?: string; weakSpots?: string[]; focus?: string[]; mix?: Record<string, number>; score?: number | null };

/** The stored Growth Plan of each brand, its Brand Strength movement and the funnel mix actually generated. */
export function AdminGrowthPlan() {
  const load = useServerFn(getGrowthPlans);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const { data, isFetching } = useQuery({ queryKey: ["admin-growth", search], queryFn: () => load({ data: { search } }) });

  return (
    <div className="space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(text); }}>
        <Input placeholder="Find a brand by name (blank shows the latest 12)" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="secondary">Show</Button>
      </form>
      {isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
      {data?.brands.map((b) => {
        const plan = (b.plan ?? null) as Plan | null;
        const a = (b.assessment ?? null) as Assessment | null;
        const delta = b.baseline && b.latest ? b.latest.score - b.baseline.score : null;
        return (
          <div key={b.id} className="surface space-y-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{b.name || "Unnamed"}</p>
                <p className="text-xs text-muted-foreground">{b.industry || "no industry set"}{b.builtOn ? ` · plan built ${b.builtOn}` : ""}</p>
              </div>
              <div className="text-right text-sm">
                {b.latest ? (
                  <>
                    <span className="font-semibold">Brand Strength {b.latest.score}</span>
                    <span className="text-muted-foreground"> (baseline {b.baseline?.score}{delta !== null ? `, ${delta >= 0 ? "+" : ""}${delta}` : ""})</span>
                  </>
                ) : <span className="text-muted-foreground">No Brand Strength snapshot yet</span>}
              </div>
            </div>
            {!plan ? (
              <p className="text-sm text-muted-foreground">No Growth Plan yet. It is created on this brand's next content generation.</p>
            ) : (
              <>
                {a && (
                  <div className="text-sm">
                    <p><span className="font-medium">Stage:</span> {a.stage} <span className="text-muted-foreground">· {a.stageNote}</span></p>
                    {!!a.weakSpots?.length && <p><span className="font-medium">Weak spots:</span> {a.weakSpots.join(", ")}</p>}
                    {!!a.focus?.length && <p><span className="font-medium">Focus:</span> {a.focus.join("; ")}</p>}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {Object.keys(STAGE_LABEL).map((k) => (
                    <div key={k} className="rounded-md border p-2 text-sm">
                      <p className="font-medium">{STAGE_LABEL[k]}</p>
                      <p className="text-xs text-muted-foreground">Target {a?.mix?.[k] ?? 0}%</p>
                      <p className="text-xs text-muted-foreground">Generated {b.tagged ? Math.round(((b.stages[k] ?? 0) / b.tagged) * 100) : 0}% ({b.stages[k] ?? 0})</p>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{b.tagged} of {b.total} posts in the last 28 days carry a funnel stage.</p>
                <div className="text-sm">
                  <p><span className="font-medium">Positioning:</span> {plan.positioning}</p>
                  <p><span className="font-medium">Ideal customer:</span> {plan.audience}</p>
                  {!!plan.where_to_reach?.length && <p><span className="font-medium">Where to reach them:</span> {plan.where_to_reach.join(", ")}</p>}
                </div>
                {!!plan.funnel?.length && (
                  <ul className="space-y-1 text-sm">
                    {plan.funnel.map((f) => <li key={f.stage}><span className="font-medium">{STAGE_LABEL[f.stage] ?? f.stage}:</span> {f.message}</li>)}
                  </ul>
                )}
                {plan.weeks?.map((w, i) => (
                  <details key={i} className="rounded-md border p-2 text-sm">
                    <summary className="cursor-pointer font-medium">Week {i + 1}: {w.theme}</summary>
                    <p className="mt-1 text-muted-foreground">Goal: {w.goal}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {w.topics.map((t, j) => <li key={j}><span className="text-muted-foreground">{STAGE_LABEL[t.stage] ?? t.stage}:</span> {t.topic}</li>)}
                    </ul>
                  </details>
                ))}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
