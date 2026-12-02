import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { getBrandStrength } from "@/lib/brand-strength.functions";
import { useBrandScope } from "@/lib/brand-scope";
import { LeadsCard } from "@/components/leads-card";

export const Route = createFileRoute("/_authenticated/brand-strength")({
  head: () => ({ meta: [{ title: "Brand Strength — LOVIZA" }] }),
  component: BrandStrength,
});

function grade(score: number) {
  if (score >= 75) return { label: "Strong", tone: "text-emerald-500" };
  if (score >= 50) return { label: "Growing", tone: "text-amber-500" };
  if (score >= 25) return { label: "Getting started", tone: "text-orange-500" };
  return { label: "Just starting", tone: "text-muted-foreground" };
}

function Trend({ points }: { points: Array<{ date: string; score: number }> }) {
  if (points.length < 2) return <p className="text-sm text-muted-foreground">Your trend line appears after the second day of measuring.</p>;
  const W = 560, H = 140, pad = 12;
  const max = Math.max(100, ...points.map((p) => p.score));
  const x = (i: number) => pad + (i * (W - pad * 2)) / (points.length - 1);
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label="Brand Strength over time">
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="currentColor" className="text-border" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" className="text-primary" />
      {points.map((p, i) => <circle key={p.date} cx={x(i)} cy={y(p.score)} r={i === points.length - 1 ? 5 : 3} className="fill-primary" />)}
    </svg>
  );
}

function BrandStrength() {
  const scope = useBrandScope();
  const q = useQuery({
    queryKey: ["brand-strength", scope.brandId ?? "single"],
    enabled: !scope.loading,
    queryFn: () => getBrandStrength({ data: { brandId: scope.brandId } }),
    staleTime: 60_000,
  });
  const d = q.data;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold">Brand Strength{d && d.ok && d.brandName ? ` · ${d.brandName}` : ""}</h1>
        <p className="text-sm text-muted-foreground">One score for how strong your brand is online, measured from your real numbers and re-measured every day.</p>
      </header>

      {q.isLoading || scope.loading ? <p className="text-sm text-muted-foreground">Measuring…</p> : null}
      {q.error ? <p className="text-sm text-destructive">Could not load your Brand Strength: {(q.error as Error).message}</p> : null}
      {d && !d.ok ? <p className="text-sm text-muted-foreground">Add your Brand Profile first and your score will appear here.</p> : null}

      {d && d.ok ? (
        <>
          <section className="grid gap-4 md:grid-cols-[220px_1fr]">
            <div className="rounded-xl border bg-card p-5 text-center">
              <div className={`text-6xl font-bold ${grade(d.score).tone}`}>{d.score}</div>
              <div className="text-xs text-muted-foreground">out of 100</div>
              <div className={`mt-2 text-sm font-semibold ${grade(d.score).tone}`}>{grade(d.score).label}</div>
              <dl className="mt-4 space-y-1 text-left text-xs">
                {d.baseline ? <div className="flex justify-between"><dt className="text-muted-foreground">Starting score ({d.baseline.date})</dt><dd className="font-semibold">{d.baseline.score}</dd></div> : null}
                {d.baseline ? <div className="flex justify-between"><dt className="text-muted-foreground">Since you started</dt><dd className="font-semibold">{d.score - d.baseline.score >= 0 ? "+" : ""}{d.score - d.baseline.score}</dd></div> : null}
                {d.weekAgo ? <div className="flex justify-between"><dt className="text-muted-foreground">This week</dt><dd className="font-semibold">{d.score - d.weekAgo.score >= 0 ? "+" : ""}{d.score - d.weekAgo.score}</dd></div> : null}
              </dl>
            </div>
            <div className="rounded-xl border bg-card p-5">
              <h2 className="mb-2 text-sm font-semibold">Day by day</h2>
              <Trend points={d.history} />
            </div>
          </section>

          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-sm font-semibold">What the Brain found</h2>
            <ul className="space-y-2 text-sm">
              {d.insights.map((t) => <li key={t} className="flex gap-2"><span aria-hidden>•</span><span>{t}</span></li>)}
            </ul>
            {d.brainRead ? <p className="mt-4 border-t pt-3 text-sm text-muted-foreground"><b className="text-foreground">Latest weekly read:</b> {d.brainRead}</p> : null}
          </section>

          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-sm font-semibold">How the score is made</h2>
            <ul className="space-y-4">
              {d.components.map((c) => (
                <li key={c.key}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium">{c.label} <span className="text-xs text-muted-foreground">({c.weight}% of the score)</span></span>
                    <span className="font-semibold">{c.value}/100</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${c.value}%` }} /></div>
                  <p className="mt-1 text-xs text-muted-foreground">{c.detail}</p>
                </li>
              ))}
            </ul>
          </section>
          <LeadsCard brandId={scope.brandId ?? null} />
        </>
      ) : null}
    </div>
  );
}
