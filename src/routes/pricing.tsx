import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  annualSavingInr,
  formatINR,
  parseBillingCycle,
  planPerMonthInr,
  planTotalInr,
  PLANS,
  type BillingCycle,
} from "@/lib/plans";
import { BillingToggle } from "@/components/billing-toggle";
import { OneTimePricingButton } from "@/components/one-time-generate";
import { previewReferral } from "@/lib/referrals.functions";
import { normalizeReferralCode, REF_STORAGE_KEY } from "@/lib/referrals.shared";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — LOVIZA" },
      {
        name: "description",
        content:
          "Three simple LOVIZA plans: Starter, Growth and Scale. Daily AI marketing content for every brand you run.",
      },
      { property: "og:title", content: "Pricing — LOVIZA" },
      {
        property: "og:description",
        content: "Starter, Growth and Scale plans for AI-generated marketing content.",
      },
    ],
  }),
  component: PricingPage,
});

function PricingPage() {
  // A referral link (…/pricing?ref=CODE) is remembered in this browser so the
  // discount survives signing up / signing in before checkout.
  const [refCode, setRefCode] = useState("");
  // Opens on Annual; a link with ?cycle=monthly still opens Monthly.
  const [cycle, setCycle] = useState<BillingCycle>("annual");
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("cycle");
    if (fromUrl) setCycle(parseBillingCycle(fromUrl));
  }, []);
  useEffect(() => {
    const fromUrl = normalizeReferralCode(new URLSearchParams(window.location.search).get("ref"));
    let stored = "";
    try {
      if (fromUrl) localStorage.setItem(REF_STORAGE_KEY, fromUrl);
      stored = localStorage.getItem(REF_STORAGE_KEY) ?? "";
    } catch {
      // Storage blocked: the code in the URL still works for this visit.
    }
    setRefCode(fromUrl || normalizeReferralCode(stored));
  }, []);

  const { data: refPreview } = useQuery({
    queryKey: ["referral-preview", refCode],
    enabled: Boolean(refCode),
    retry: false,
    queryFn: () => previewReferral({ data: { code: refCode } }),
  });

  const { data: session } = useQuery({
    queryKey: ["session-check"],
    queryFn: async () => (await supabase.auth.getSession()).data.session,
  });

  const { data: currentPlanId } = useQuery({
    queryKey: ["current-plan-id"],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return null;
      const { data: sub } = await supabase
        .from("subscriptions")
        .select("plan")
        .eq("user_id", userData.user.id)
        .in("status", ["pending", "active"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return sub?.plan ?? null;
    },
  });

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <header className="mx-auto flex w-full max-w-6xl shrink-0 items-center justify-between px-6 py-4">
        <Link to="/" className="font-display text-lg font-bold">
          LOVIZA<span className="text-[1.2em] text-primary">AI</span><span className="ml-1 align-baseline text-[0.5em] font-semibold tracking-wide text-muted-foreground">BETA</span>
        </Link>
        <Button variant="outline" asChild>
          <Link to={session ? "/calendar" : "/auth"}>{session ? "Back to Main" : "Sign in"}</Link>
        </Button>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 overflow-y-auto px-6 pb-6">
        <div className="text-center">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <h1 className="text-2xl font-bold">Pick your plan</h1>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              or
            </span>
            <OneTimePricingButton />
          </div>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            Upgrade or downgrade at any time.
          </p>
        </div>

        {refPreview?.valid && (
          <p className="mx-auto mt-4 max-w-xl rounded-xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-center text-sm">
            Referral code <span className="font-mono font-semibold">{refPreview.code}</span>{" "}
            applied: <strong>{refPreview.discountPercent}% off</strong> your first plan at checkout.
          </p>
        )}

        <div className="mt-5 flex justify-center">
          <BillingToggle value={cycle} onChange={setCycle} />
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {PLANS.map((plan) => {
            const isCurrent = currentPlanId === plan.id;
            return (
              <div
                key={plan.id}
                className={`surface flex flex-col p-5 ${
                  plan.highlight ? "ring-2 ring-primary" : ""
                } ${isCurrent ? "opacity-80" : ""}`}
              >
                {isCurrent ? (
                  <span className="mb-2 w-fit rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold">
                    Your current plan
                  </span>
                ) : (
                  plan.highlight && (
                    <span className="mb-2 w-fit rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
                      Most popular
                    </span>
                  )
                )}
                <h2 className="text-lg font-semibold">{plan.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{plan.tagline}</p>
                <p className="mt-4 font-display text-3xl font-bold">
                  {cycle === "annual" && (
                    <span className="mr-2 text-base font-normal text-muted-foreground line-through">
                      {formatINR(plan.priceMonthly)}
                    </span>
                  )}
                  {formatINR(planPerMonthInr(plan, cycle))}
                  <span className="text-sm font-normal text-muted-foreground">/month</span>
                </p>
                <p className="mt-1 min-h-[1.25rem] text-xs text-muted-foreground">
                  {cycle === "annual"
                    ? `Billed ${formatINR(planTotalInr(plan, "annual"))} once a year. You save ${formatINR(annualSavingInr(plan))}.`
                    : "Billed monthly."}
                </p>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {plan.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span className="text-muted-foreground">{f}</span>
                    </li>
                  ))}
                </ul>
                {isCurrent ? (
                  <Button className="mt-5 w-full" variant="outline" disabled>
                    Your Current Plan
                  </Button>
                ) : (
                  <Button
                    className="mt-5 w-full"
                    variant={plan.highlight ? "default" : "outline"}
                    asChild
                  >
                    {session ? (
                      <Link to="/checkout" search={{ plan: plan.id, cycle }}>
                        {currentPlanId ? `Switch to ${plan.name}` : `Choose ${plan.name}`}
                      </Link>
                    ) : (
                      <Link to="/auth" search={{ redirect: "/pricing" }}>
                        Choose {plan.name}
                      </Link>
                    )}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
