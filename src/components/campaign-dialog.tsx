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
  // Day 1: the promise and the free-week offer.
  { day: 0, type: "linkedin_post", time: "09:00", topic: "Your brand can grow on autopilot. Set up once, and LOVIZA writes, designs, schedules and posts for you. Offer: send your website and get a week of content free (first 20 businesses, wording as in Current offers). Ask readers to reply with their website." },
  { day: 0, type: "twitter_post", time: "10:00", topic: "Set up once. Never post again. Send your website and get a week of content free. First 20 businesses." },
  { day: 0, type: "instagram_post", time: "20:00", topic: "Send us your website and we will make a week of content for your business, free. First 20 businesses only. Comment your business name." },
  // Day 2: the case-study business starts (use only facts and numbers that are in the Brand Profile).
  { day: 1, type: "linkedin_post", time: "09:00", topic: "Day 1 of 7: the real business we are running on autopilot this week, with zero effort from its owner. Show where they start today, using only facts and numbers in the Brand Profile." },
  { day: 1, type: "instagram_post", time: "20:00", topic: "Day 1 of 7: meet the business LOVIZA is growing on autopilot this week. Where it starts today." },
  // Day 3: show the work.
  { day: 2, type: "linkedin_post", time: "09:00", topic: "The week LOVIZA built for the case-study business: posts for LinkedIn, Instagram, Facebook and X from one Brand Profile, and nobody wrote a post by hand." },
  { day: 2, type: "facebook_post", time: "11:00", topic: "A tip for local business owners: pages go quiet because owners run out of time, not ideas. Set up your posting once and let it run. No link, invite questions." },
  { day: 2, type: "instagram_post", time: "20:00", topic: "Day 3 of 7: a full week of posts made for our case-study business, without the owner writing a word." },
  // Day 4: agencies and referrals.
  { day: 3, type: "linkedin_post", time: "08:30", topic: "For agencies and freelancers: run content for many clients from one LOVIZA Scale account. Anyone can also earn 20% on every plan payment a referred customer makes, using their own referral link." },
  { day: 3, type: "twitter_post", time: "10:00", topic: "Agencies: manage many clients' content from one account. Everyone: earn 20% on every payment your referrals make." },
  { day: 3, type: "instagram_post", time: "20:00", topic: "Share your LOVIZA link and earn 20% on every plan payment your referrals make. How to find your link." },
  // Day 5: useful teardown, no unverified numbers.
  { day: 4, type: "linkedin_post", time: "09:00", topic: "What most small business pages are missing: a regular posting rhythm, one clear offer, one clear next step. How to fix each one." },
  { day: 4, type: "facebook_post", time: "11:00", topic: "Three things to check on your business page today: when you last posted, whether your offer is clear, whether people know what to do next." },
  { day: 4, type: "instagram_post", time: "20:00", topic: "Check your page in 60 seconds: last post, clear offer, clear next step." },
  // Day 6: results so far (real numbers only).
  { day: 5, type: "linkedin_post", time: "09:00", topic: "Day 6 of 7: how the case-study business is doing so far. Use only real results and numbers that are in the Brand Profile." },
  { day: 5, type: "instagram_post", time: "18:00", topic: "Day 6 of 7: the results so far for our case-study business." },
  // Day 7: results, annual offer, next 10 businesses.
  { day: 6, type: "linkedin_post", time: "09:00", topic: "Week one results from the case-study business, and what we learned. Next: the following businesses to get a free week. Pay annually and save 40% (wording as in Current offers)." },
  { day: 6, type: "twitter_post", time: "10:00", topic: "Week one done. Brand growth on autopilot, set up once. Pay annually and save 40%." },
  { day: 6, type: "instagram_post", time: "20:00", topic: "Thank you to everyone who sent their website this week. Next free weeks open now. Pay annually and save 40%." },
  { day: 0, type: "instagram_reel", time: "19:00", topic: "Reel: your brand grows on autopilot. Set up once, LOVIZA writes, designs, schedules and posts. Send your website for a free week." },
  { day: 1, type: "instagram_reel", time: "19:00", topic: "Reel: day 1 of 7 with the case-study business. What a week of posting by hand costs an owner, and what autopilot changes." },
  { day: 2, type: "instagram_reel", time: "19:00", topic: "Reel: the week LOVIZA built, shown post by post, with nobody writing a word by hand." },
  { day: 3, type: "instagram_reel", time: "19:00", topic: "Reel: for agencies and freelancers, run many clients from one account. Anyone can earn 20% on every payment their referrals make." },
  { day: 4, type: "instagram_reel", time: "19:00", topic: "Reel: three things to check on your business page in 60 seconds: last post, clear offer, clear next step." },
  { day: 5, type: "instagram_reel", time: "19:00", topic: "Reel: day 6 of 7, how the case-study business is doing, real results only." },
  { day: 6, type: "instagram_reel", time: "19:00", topic: "Reel: week one done. Set up once, never post again. Next free weeks open. Pay annually and save 40%." },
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
