import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { AUTOPOST_SLOTS } from "@/lib/autopost";

/** India time now: today's date and HH:MM. Posting times are India time, like the publishing job. */
function istNow(): { today: string; hhmm: string } {
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  return { today: ist.slice(0, 10), hhmm: ist.slice(11, 16) };
}

/** "now", or a slot such as "16:00". */
export type PostTiming = "now" | string;

/**
 * The popup after "Yes, post": choose when the selected cards go out, then press "Schedule Posts".
 * `ask({ count, dates })` resolves with the choice, or null when the box is closed. `dates` are the cards' days:
 * a time that has already passed today cannot be picked for a card dated today.
 */
export function usePostTiming(): {
  ask: (input: { count: number; dates: string[] }) => Promise<PostTiming | null>;
  dialog: ReactNode;
} {
  const [state, setState] = useState<{ count: number; hasToday: boolean } | null>(null);
  const [choice, setChoice] = useState<PostTiming>("now");
  const resolver = useRef<((v: PostTiming | null) => void) | null>(null);

  const ask = useCallback((input: { count: number; dates: string[] }) => {
    const { today, hhmm } = istNow();
    // A card dated before today goes out today, so it is "today" for the purpose of passed times.
    const hasToday = input.dates.some((d) => d <= today);
    const firstOpen = hasToday ? AUTOPOST_SLOTS.find((s) => s.value > hhmm)?.value : AUTOPOST_SLOTS[2].value;
    setChoice(firstOpen ?? "now");
    return new Promise<PostTiming | null>((resolve) => {
      resolver.current?.(null);
      resolver.current = resolve;
      setState({ count: input.count, hasToday });
    });
  }, []);

  const close = (value: PostTiming | null) => {
    resolver.current?.(value);
    resolver.current = null;
    setState(null);
  };

  const { hhmm } = istNow();
  const dialog = (
    <Dialog open={state !== null} onOpenChange={(open) => { if (!open) close(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>When should these go out?</DialogTitle>
          <DialogDescription>
            Choose one posting time (India time) for the {state?.count ?? 0} selected card{state?.count === 1 ? "" : "s"}.
          </DialogDescription>
        </DialogHeader>
        <RadioGroup value={choice} onValueChange={setChoice} className="gap-2">
          {AUTOPOST_SLOTS.map((s) => {
            const passed = Boolean(state?.hasToday) && s.value <= hhmm;
            return (
              <div key={s.value} className={`flex items-center gap-3 rounded-md border border-border px-3 py-2 ${passed ? "opacity-50" : ""}`}>
                <RadioGroupItem value={s.value} id={`slot-${s.value}`} disabled={passed} />
                <Label htmlFor={`slot-${s.value}`} className="flex-1 cursor-pointer">
                  {s.label} IST{passed ? " (already passed today)" : ""}
                </Label>
              </div>
            );
          })}
          <div className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
            <RadioGroupItem value="now" id="slot-now" />
            <Label htmlFor="slot-now" className="flex-1 cursor-pointer">
              Post immediately
            </Label>
          </div>
        </RadioGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button onClick={() => close(choice)}>Schedule Posts</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { ask, dialog };
}
