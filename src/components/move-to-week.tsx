import { useMemo, useState } from "react";
import { addDays, format, startOfWeek } from "date-fns";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/** Monday of every week from 4 weeks back to 26 weeks ahead, as yyyy-MM-dd. */
function weekOptions(): Array<{ value: string; label: string }> {
  const thisWeek = startOfWeek(new Date(), { weekStartsOn: 1 });
  const out: Array<{ value: string; label: string }> = [];
  for (let i = -4; i <= 26; i += 1) {
    const start = addDays(thisWeek, i * 7);
    const end = addDays(start, 6);
    const tag = i === 0 ? " (this week)" : i === 1 ? " (next week)" : "";
    out.push({ value: format(start, "yyyy-MM-dd"), label: `${format(start, "d MMM")} – ${format(end, "d MMM yyyy")}${tag}` });
  }
  return out;
}

/** "Move to": tick one or more weeks, then press Move. Each card keeps its weekday. */
export function MoveToWeekDialog({
  open,
  onOpenChange,
  count,
  busy,
  onMove,
  mode = "move",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  busy: boolean;
  onMove: (weekStarts: string[]) => void;
  /** "copy" leaves the ticked cards where they are and adds a copy of each in every ticked week. */
  mode?: "move" | "copy";
}) {
  const options = useMemo(weekOptions, [open]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (value: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  const chosen = [...picked].sort();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setPicked(new Set());
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "copy" ? "Copy to other weeks" : "Move to other weeks"}</DialogTitle>
          <DialogDescription>
            {mode === "copy"
              ? `${count} selected card${count === 1 ? "" : "s"} stay where they are. A copy of each is placed in every week you tick, on the same weekday, in the same tab (a posted card's copy goes to Reviewed - ready to Post).`
              : `${count} selected card${count === 1 ? "" : "s"} go to the earliest week you tick, on the same weekday. Tick more weeks to also place a copy in each of them.`}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-border p-2">
          {options.map((o) => (
            <div key={o.value} className="flex items-center gap-3 rounded px-2 py-1.5 hover:bg-muted/50">
              <Checkbox id={`wk-${o.value}`} checked={picked.has(o.value)} onCheckedChange={() => toggle(o.value)} />
              <Label htmlFor={`wk-${o.value}`} className="flex-1 cursor-pointer text-sm font-normal">
                {o.label}
              </Label>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => onMove(chosen)} disabled={chosen.length === 0 || busy}>
            {mode === "copy"
              ? busy ? "Copying…" : chosen.length > 1 ? `Copy (${chosen.length} weeks)` : "Copy"
              : busy ? "Moving…" : chosen.length > 1 ? `Move (${chosen.length} weeks)` : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
