import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { recordTermsConsent } from "@/lib/terms-consent.functions";
import { PRIVACY_URL, TERMS_CONSENT_TEXT, TERMS_URL, TERMS_VERSION, takeTermsTick } from "@/lib/terms";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

/**
 * Makes sure every signed-in user has accepted the current Terms and Privacy Policy.
 * - A tick made on the sign-in page (kept across the Google/Apple/email redirect) is saved here.
 * - Anyone with no record for the current version, such as existing users or a lost tick, must
 *   accept before using the app.
 */
export function TermsGate() {
  const save = useServerFn(recordTermsConsent);
  const [needed, setNeeded] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user || cancelled) return;
      const { data } = await supabase
        .from("terms_consents" as never)
        .select("id")
        .eq("user_id", auth.user.id)
        .eq("terms_version", TERMS_VERSION)
        .limit(1);
      if (cancelled) return;
      if ((data ?? []).length > 0) return;
      const tick = takeTermsTick();
      if (tick) {
        try {
          await save({ data: { method: tick.method, tickedAt: tick.tickedAt } });
          return;
        } catch {
          /* fall through to the in-app acceptance */
        }
      }
      setNeeded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [save]);

  async function accept() {
    setBusy(true);
    try {
      await save({ data: { method: "in_app", tickedAt: new Date().toISOString() } });
      setNeeded(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save your acceptance. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={needed}>
      <AlertDialogContent onEscapeKeyDown={(e) => e.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Terms of Service and Privacy Policy</AlertDialogTitle>
          <AlertDialogDescription>Please accept them to keep using LOVIZA.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex items-start gap-2">
          <input
            id="terms-gate-agree"
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
          />
          <label htmlFor="terms-gate-agree" className="text-sm leading-snug">
            I have read and agree to the{" "}
            <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Terms of Service</a>{" "}
            and{" "}
            <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Privacy Policy</a>.
          </label>
        </div>
        <Button onClick={accept} disabled={!agreed || busy} className="w-full">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Accept and continue
        </Button>
        <p className="sr-only">{TERMS_CONSENT_TEXT}</p>
      </AlertDialogContent>
    </AlertDialog>
  );
}
