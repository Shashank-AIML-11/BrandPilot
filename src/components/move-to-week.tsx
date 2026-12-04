import { useMemo, useState } from "react";
import { addDays, format, startOfWeek } from "date-fns";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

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

/** "Move to": pick a week, then press Move. Each card keeps its weekday. */
export function MoveToWeekDialog({
  open,
  onOpenChange,
  count,
  busy,
  onMove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  busy: boolean;
  onMove: (weekStart: string) => void;
}) {
  const options = useMemo(weekOptions, [open]);
  const [week, setWeek] = useState<string>("");
  const chosen = week || options.find((o) => o.label.endsWith("(next week)"))?.value || "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to another week</DialogTitle>
          <DialogDescription>
            {count} selected card{count === 1 ? "" : "s"} will move to the week you choose, on the same weekday. Their repeats move with them.
          </DialogDescription>
        </DialogHeader>
        <Select value={chosen} onValueChange={setWeek}>
          <SelectTrigger aria-label="Week">
            <SelectValue placeholder="Select a week" />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => onMove(chosen)} disabled={!chosen || busy}>
            {busy ? "Moving…" : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
