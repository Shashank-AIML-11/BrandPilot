/**
 * Campaign mode (owner account only): a table of dated cards, each with its own format, time and topic.
 * "Queue campaign" makes LOVIZA write every card about its topic and schedule it at its exact time.
 */
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { queueCampaign } from "@/lib/content.functions";
import { CAMPAIGN_TYPES, validateCampaign, type CampaignEntry } from "@/lib/campaign";

type Row = CampaignEntry & { key: number };

/** The first 7 days of the LOVIZA launch plan. `day` counts from the start date (0 = start date). */
const LAUNCH_PLAN: Array<{ day: number; type: string; time: string; topic: string }> = [
  { day: 0, type: "linkedin_post", time: "09:00", topic: "Why I built LOVIZA: small businesses cannot keep up with posting every day. Invite readers to send their business name for a free week of content." },
  { day: 0, type: "instagram_post", time: "20:00", topic: "LOVIZA will make a week of social media content for your business, free. Send us your business name." },
  { day: 1, type: "linkedin_post", time: "09:00", topic: "One week of content for a cafe in 10 minutes: what LOVIZA produces from one Brand Profile (sample brand)." },
  { day: 1, type: "instagram_post", time: "20:00", topic: "Before and after: a cafe's posting week by hand versus with LOVIZA." },
  { day: 2, type: "linkedin_post", time: "09:00", topic: "Three reasons small business posts get no reach, and how to fix each one." },
  { day: 2, type: "facebook_post", time: "11:00", topic: "A useful tip for local business owners: why consistent posting beats occasional big posts. No link, invite questions." },
  { day: 2, type: "instagram_post", time: "20:00", topic: "The three most common reasons small business posts get no reach." },
  { day: 3, type: "linkedin_post", time: "09:00", topic: "Founding Member offer for the first businesses to join LOVIZA, using the wording in Current offers exactly." },
  { day: 3, type: "twitter_post", time: "10:00", topic: "Founding Members are open: the first businesses to join LOVIZA get the launch offer." },
  { day: 3, type: "instagram_post", time: "20:00", topic: "Founding Member offer: who it is for and how to join LOVIZA." },
  { day: 4, type: "linkedin_post", time: "08:30", topic: "For agencies and freelancers: resell LOVIZA to your clients and earn commission every month." },
  { day: 4, type: "twitter_post", time: "10:00", topic: "Agencies and freelancers: add LOVIZA to your services and earn commission on every client." },
  { day: 4, type: "instagram_post", time: "20:00", topic: "A sample week of content LOVIZA made for a small business, and what the owner had to do." },
  { day: 5, type: "linkedin_post", time: "09:00", topic: "Live demo tonight at 7 PM: send your website and we will build your content live." },
  { day: 5, type: "instagram_post", time: "18:00", topic: "Live demo at 7 PM today: send your website and watch LOVIZA build your content." },
  { day: 6, type: "linkedin_post", time: "09:00", topic: "Week one with LOVIZA: what we learned from helping small businesses with their content." },
  { day: 6, type: "instagram_post", time: "20:00", topic: "Thank you to the first businesses who tried LOVIZA this week." },
];

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

let nextKey = 1;

export function CampaignDialog({
  open,
  onOpenChange,
  brandId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandId?: string | null;
}) {
  const queue = useServerFn(queueCampaign);
  const queryClient = useQueryClient();
  const [start, setStart] = useState(todayIst());
  const [rows, setRows] = useState<Row[]>([]);
  const [autopost, setAutopost] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadLaunchPlan = (from: string) =>
    setRows(LAUNCH_PLAN.map((p) => ({ key: nextKey++, date: addDaysIso(from, p.day), type: p.type, time: p.time, topic: p.topic })));

  const update = (key: number, patch: Partial<CampaignEntry>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const sorted = useMemo(() => [...rows].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)), [rows]);

  async function submit() {
    const checked = validateCampaign(rows.map(({ key: _k, ...e }) => e));
    if (checked.problems.length) {
      toast.error(checked.problems[0]);
      return;
    }
    setBusy(true);
    try {
      const result = await queue({ data: { ...(brandId ? { brandId } : {}), autopost, entries: checked.entries } });
      await queryClient.invalidateQueries({ queryKey: ["content"] });
      await queryClient.invalidateQueries({ queryKey: ["generation-job"] });
      toast.success(`${result.queued} cards queued from ${result.first} to ${result.last}. They are written in the background.`);
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not queue the campaign.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Campaign mode</DialogTitle>
          <DialogDescription>
            Each row becomes one card about its topic, scheduled at its date and time (India time). Cards already on
            these dates that are not posted are replaced.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <div className="mb-1 text-xs text-muted-foreground">Start date</div>
            <Input type="date" className="h-8 w-40" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => loadLaunchPlan(start)}>
            Load the 7-day launch plan
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRows((l) => [...l, { key: nextKey++, date: start, type: "linkedin_post", time: "09:00", topic: "" }])}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Add card
          </Button>
        </div>

        {sorted.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No cards yet. Load the launch plan or add a card.</p>
        ) : (
          <div className="space-y-2">
            {sorted.map((r) => (
              <div key={r.key} className="grid gap-2 rounded-md border p-2 md:grid-cols-[130px_150px_90px_1fr_32px]">
                <Input type="date" className="h-8" value={r.date} onChange={(e) => update(r.key, { date: e.target.value })} />
                <Select value={r.type} onValueChange={(v) => update(r.key, { type: v })}>
                  <SelectTrigger className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CAMPAIGN_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input type="time" className="h-8" value={r.time} onChange={(e) => update(r.key, { time: e.target.value })} />
                <Textarea
                  rows={2}
                  className="min-h-0 text-xs"
                  placeholder="Topic for this card"
                  value={r.topic}
                  onChange={(e) => update(r.key, { topic: e.target.value })}
                />
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={autopost} onCheckedChange={(v) => setAutopost(v === true)} className="mt-0.5" />
          <span>
            Post each card automatically at its time. Turn this off to review the cards and post them yourself.
            <span className="block text-xs text-muted-foreground">
              Automatic posting needs the Admin Portal Autopost switch ON and the channel connected. The check runs
              every 30 minutes, so a card goes out within 30 minutes of its time.
            </span>
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy || rows.length === 0} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            Queue campaign ({rows.length})
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
