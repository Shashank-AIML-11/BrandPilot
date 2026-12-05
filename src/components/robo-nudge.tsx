import { useEffect, useState } from "react";
import { X } from "lucide-react";

const KEY = "loviza_robo_nudge_seen";

/**
 * Loviza the robot points at a tab that needs the user: shown once per browser session, only while there is
 * something waiting, until the user taps the tab or closes it. Motion is switched off for people who ask for less.
 */
export function RoboNudge({ count, active, onDismiss }: { count: number; active: boolean; onDismiss: () => void }) {
  const [seen, setSeen] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      setSeen(sessionStorage.getItem(KEY) === "1");
    } catch {
      setSeen(false);
    }
    const t = window.setTimeout(() => setReady(true), 900);
    return () => window.clearTimeout(t);
  }, []);
  const hide = () => {
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      /* the nudge simply shows again next time */
    }
    setSeen(true);
    onDismiss();
  };
  // Closes itself after a while so it never nags.
  useEffect(() => {
    if (seen || !ready || !active || count <= 0) return;
    const t = window.setTimeout(hide, 20_000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, ready, active, count]);
  if (seen || !ready || !active || count <= 0) return null;
  return (
    <div className="absolute left-1/2 top-full z-30 mt-1 w-60 -translate-x-1/2" role="status">
      <style>{`
        @keyframes loviza-tap { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-7px) } }
        @keyframes loviza-bob { 0%,100% { transform: translateY(0) rotate(-2deg) } 50% { transform: translateY(-4px) rotate(2deg) } }
        @media (prefers-reduced-motion: no-preference) {
          .loviza-tap { animation: loviza-tap 0.9s ease-in-out infinite }
          .loviza-bob { animation: loviza-bob 2.4s ease-in-out infinite }
        }
      `}</style>
      <div className="loviza-tap flex justify-center text-3xl leading-none" aria-hidden>👆</div>
      <div className="relative flex items-center gap-3 rounded-2xl border border-primary/40 bg-card p-3 shadow-xl">
        <button type="button" onClick={hide} aria-label="Close" className="absolute right-1.5 top-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
        <img src="/images/loviza-robo.png" alt="Loviza the robot" width={52} height={72} className="loviza-bob h-[72px] w-[52px] shrink-0 object-contain" />
        <p className="pr-3 text-sm leading-snug">
          <b>{count} card{count === 1 ? " is" : "s are"} ready to post.</b> Tap this tab to review and publish.
        </p>
      </div>
    </div>
  );
}
