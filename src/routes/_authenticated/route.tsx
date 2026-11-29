import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app-shell";
import { PlanStatusBanner } from "@/components/plan-status-banner";
import { ApprovalGate } from "@/components/approval-gate";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { user: data.user };
  },
  component: () => (
    <ApprovalGate>
      <AppShell>
        <PlanStatusBanner />
        <Outlet />
      </AppShell>
    </ApprovalGate>
  ),
});
