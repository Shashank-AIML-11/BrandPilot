import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getApprovalStatus } from "@/lib/approval.functions";
import { Button } from "@/components/ui/button";

/**
 * Test site only: a new account sees this screen until the admin approves it. It re-checks every few
 * seconds, so the app opens by itself once approved. If the check itself fails the app still loads;
 * the server refuses unapproved accounts anyway.
 */
export function ApprovalGate({ children }: { children: ReactNode }) {
  const { data, isLoading } = useQuery({
    queryKey: ["approval-status"],
    queryFn: () => getApprovalStatus(),
    retry: 1,
    refetchInterval: (q) => (q.state.data && (!q.state.data.approved || q.state.data.disabled) ? 8000 : 30000),
  });

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (data?.disabled) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="surface max-w-md space-y-4 p-8 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-destructive" />
          <h1 className="text-xl font-bold">Account suspended</h1>
          <p className="text-sm text-muted-foreground">
            Your access to LOVIZA is switched off. Please contact support to get it turned back on.
          </p>
          <Button
            variant="outline"
            onClick={async () => {
              await supabase.auth.signOut();
              window.location.href = "/auth";
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }
  if (!data || data.approved) return <>{children}</>;

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="surface max-w-md space-y-4 p-8 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
        <h1 className="text-xl font-bold">Waiting for approval</h1>
        <p className="text-sm text-muted-foreground">
          Your sign-up has reached the LOVIZA team. This test site opens only after we approve your account.
          This page checks again by itself, so you can keep it open.
        </p>
        <Button
          variant="outline"
          onClick={async () => {
            await supabase.auth.signOut();
            window.location.href = "/auth";
          }}
        >
          Sign out
        </Button>
      </div>
    </div>
  );
}
