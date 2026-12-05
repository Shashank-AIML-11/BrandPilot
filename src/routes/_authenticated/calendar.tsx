import { useBrandScope } from "@/lib/brand-scope";
import { useMe } from "@/components/app-shell";
import { autopostSlotLabel, autopostSlotOf, isAutopostOn } from "@/lib/autopost";
import { useEffect, useMemo, useState, useRef, } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAutomationStatus } from "@/lib/automation-status.functions";
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  isSameMonth,
  isToday,
  parseISO,
  startOfMonth,
  startOfWeek,
  endOfWeek,
} from "date-fns";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Send,
  ImageOff,
  CheckCircle2,
  CalendarDays,
  Copy,
  MessageCircle,
  Trash2,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { cachedMediaUrl, prefetchMediaUrls } from "@/lib/media";
import { queueMonthGeneration, processGenerationQueueNow, processVideoQueueNow } from "@/lib/content.functions";
import { getPlanStatus } from "@/lib/payments.functions";
import { publishAllContent, publishContentItem } from "@/lib/channels.functions";
import { useServerFn } from "@tanstack/react-start";
import { Checkbox } from "@/components/ui/checkbox";
import { PlatformIcon, PlatformLogo } from "@/components/platform-icon";
import { usePostConfirm } from "@/components/post-confirm";
import { usePostTiming } from "@/components/schedule-posts";
import { recordPostWithoutReviewConsent } from "@/lib/post-consent.functions";
import { POST_WITHOUT_REVIEW_TEXT } from "@/lib/post-consent";
import { ShareWhatsAppDialog } from "@/components/share-whatsapp-dialog";
import { MoveToWeekDialog } from "@/components/move-to-week";
import { RoboNudge } from "@/components/robo-nudge";
import { CampaignDialog } from "@/components/campaign-dialog";
import { NOT_CAMPAIGN, isCampaignPlan } from "@/lib/campaign";

import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

import {
  ContentDetailDialog,
  isFailedItem,
  typeStyles,
  type ContentItem,
} from "@/components/content-detail-dialog";

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({
    meta: [
      { title: "Content Calendar — LOVIZA" },
      {
        name: "description",
        content:
          "A month of platform-native posts, carousels and videos scheduled day by day across channels.",
      },
      {
        property: "og:title",
        content: "Content Calendar — LOVIZA",
      },
      {
        property: "og:description",
        content:
          "Open any day to review, enable or disable scheduled content.",
      },
    ],
  }),
  component: CalendarPage,
});

function CalendarPage() {
  return <CalendarView />;
}

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Production app (app.loviza.click). "Refresh Calendar" is a testing tool, so it is
 * hidden there. Set VITE_APP_ENV=production in Vercel to override the host check.
 */
const IS_PRODUCTION_APP =
  import.meta.env["VITE_APP_ENV"] === "production" ||
  (typeof window !== "undefined" && window.location.hostname === "app.loviza.click");

type ReviewTab = "generated" | "reviewed" | "posted";
const REVIEW_TABS: Array<{ id: ReviewTab; label: string }> = [
  { id: "generated", label: "Generated" },
  { id: "reviewed", label: "Reviewed - Ready to Post" },
  { id: "posted", label: "Posted" },
];
// A card the AI failed to generate can never be reviewed or posted, so it stays in "Generated".
const reviewTabOf = (item: ContentItem): ReviewTab =>
  isFailedItem(item) ? "generated" : item.status === "posted" ? "posted" : item.reviewed_at ? "reviewed" : "generated";

/** Channels each format may be posted to (same split the detail dialog uses). */
const CHANNELS_BY_TYPE: Record<string, string[]> = {
  blog: ["Website", "LinkedIn", "Medium", "Quora"],
  linkedin_post: ["LinkedIn"],
  instagram_post: ["Instagram"],
  instagram_reel: ["Instagram"],
  facebook_post: ["Facebook"],
  twitter_post: ["X"],
  pinterest: ["Pinterest"],
  youtube_short: ["YouTube"],
  tiktok_video: ["TikTok"],
  product_service_video: ["YouTube", "Website"],
  carousel: ["LinkedIn", "Instagram"],
};

/**
 * The calendar. `campaign` switches it to "My Campaign Calendar": the same weekly and monthly views and the same
 * Generated / Reviewed / Posted tabs, but showing ONLY campaign cards. The routine calendar never shows campaign
 * cards, and the campaign calendar never shows routine ones.
 */
export function CalendarView({ campaign = false }: { campaign?: boolean }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  // Opens on the current week (full cards under each day); "Monthly" shows the month grid.
  const [view, setView] = useState<"month" | "week">("week");
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [reviewTab, setReviewTab] = useState<ReviewTab>("generated");

  // Autopost ON: one tab ("Generated - Ready to Autopost"), no review, no ticking, no Post now.
  // Autopost OFF: review each card, then post from "Reviewed - Ready to Post".
  const { data: me } = useMe();
  // Same rule as the sidebar switch: the Admin Portal Autopost switch overrides the account's own.
  const { data: automation } = useQuery({
    queryKey: ["automation-status"],
    queryFn: () => getAutomationStatus(),
    staleTime: 60_000,
  });
  // The campaign calendar always shows the three tabs (Generated, Reviewed - Ready to Post, Posted); each campaign card autoposts at its own time.
  const autopostOn = !campaign && isAutopostOn(me) && automation?.autopost !== false;
  const [todayKey, setTodayKey] = useState(() => format(new Date(), "yyyy-MM-dd"));
  useEffect(() => {
    // Re-check every minute so the tick boxes appear at 12 AM without a page reload.
    const refresh = () => setTodayKey(format(new Date(), "yyyy-MM-dd"));
    const t = setInterval(refresh, 60_000);
    // Browsers throttle timers in background tabs, so also re-check when the tab wakes up.
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  // Keep "the current week" current. If the page is left open past Sunday midnight while it is
  // showing the week that was current, move on to the new current week. A week the user
  // deliberately browsed to (past or future) is left alone.
  const currentWeekKey = format(startOfWeek(parseISO(todayKey), { weekStartsOn: 1 }), "yyyy-MM-dd");
  const previousCurrentWeekKey = useRef(currentWeekKey);
  useEffect(() => {
    const previous = previousCurrentWeekKey.current;
    if (previous === currentWeekKey) return;
    previousCurrentWeekKey.current = currentWeekKey;
    if (format(weekStart, "yyyy-MM-dd") === previous) {
      const next = parseISO(currentWeekKey);
      setWeekStart(next);
      setCursor(startOfMonth(next));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWeekKey]);

  /** Jump back to today: the current week in Weekly view, the current month in Monthly view. */
  function goToToday() {
    const thisWeek = startOfWeek(new Date(), { weekStartsOn: 1 });
    setWeekStart(thisWeek);
    setCursor(startOfMonth(thisWeek));
  }
  useEffect(() => {
    if (autopostOn) setReviewTab("generated");
  }, [autopostOn]);
  const tabOf = (item: ContentItem): ReviewTab => (autopostOn ? "generated" : reviewTabOf(item));
  /**
   * Manual posting: reviewed cards dated today (or earlier, if one was missed), and any card
   * already posted (so it can be posted again). Failed cards are never postable.
   */
  const isRoot = Boolean(me?.isRoot);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  // The root (owner) account can select and post any card: any date, reviewed or not,
  // with Autopost on or off. Failed cards still have nothing to post.
  const canPostNow = (item: ContentItem) =>
    isRoot
      ? !isFailedItem(item)
      : !autopostOn &&
    !isFailedItem(item) &&
    (reviewTabOf(item) === "posted" ||
      (reviewTabOf(item) === "reviewed" && item.scheduled_date <= todayKey));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [shareOpen, setShareOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [postProgress, setPostProgress] = useState<{ done: number; total: number } | null>(null);
  const { ask: askPost, dialog: postDialog } = usePostConfirm();
  const { ask: askTiming, dialog: timingDialog } = usePostTiming();
  const [moveOpen, setMoveOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [roboDone, setRoboDone] = useState(false);
  const [dropDay, setDropDay] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const publishItem = useServerFn(publishContentItem);
  const recordConsent = useServerFn(recordPostWithoutReviewConsent);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [detail, setDetail] = useState<ContentItem | null>(null);

  const [queueing, setQueueing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [posting, setPosting] = useState(false);

  const processingGeneration = useRef(false);
  const processingMedia = useRef(false);

  const monthKey = format(cursor, "yyyy-MM");
  // Agency (Scale) accounts work on one brand at a time; single-brand accounts have no filter.
  const scope = useBrandScope();
  // Campaign calendar: open on the week of the campaign's first card (once).
  const jumped = useRef(false);
  useEffect(() => {
    if (!campaign || jumped.current || scope.loading) return;
    jumped.current = true;
    void (async () => {
      const { data } = await supabase
        .from("content_items")
        .select("scheduled_date")
        .match(scope.brandId ? { brand_id: scope.brandId } : {})
        .eq("style_meta->>campaign", "true")
        .eq("calendar_hidden", false)
        .order("scheduled_date", { ascending: true })
        .limit(1);
      const first = (data as unknown as Array<{ scheduled_date: string }> | null)?.[0]?.scheduled_date;
      if (first) {
        const d = startOfWeek(parseISO(first), { weekStartsOn: 1 });
        setWeekStart(d);
        setCursor(startOfMonth(d));
      }
    })();
  }, [campaign, scope.loading, scope.brandId]);
  const brandFilter = scope.brandId ? { brand_id: scope.brandId } : {};
  const monthStart = startOfMonth(cursor);
  const monthEnd = endOfMonth(cursor);

  const weekEnd = endOfWeek(weekStart, { weekStartsOn: 1 });
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekLabel = `${format(weekStart, "d MMM")} – ${format(weekEnd, "d MMM yyyy")}`;

  // The week the "Generate Content" button works on: the selected week in Weekly view,
  // otherwise the current week.
  const currentWeekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const targetWeekStart = view === "week" ? weekStart : currentWeekStart;
  const targetWeekEnd = endOfWeek(targetWeekStart, { weekStartsOn: 1 });
  const targetIsCurrent = format(targetWeekStart, "yyyy-MM-dd") === format(currentWeekStart, "yyyy-MM-dd");
  const targetIsPast = format(targetWeekEnd, "yyyy-MM-dd") < format(new Date(), "yyyy-MM-dd");

  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(monthStart, { weekStartsOn: 1 }),
        end: endOfWeek(monthEnd, { weekStartsOn: 1 }),
      }),
    [monthStart, monthEnd],
  );

  /*
   * LOAD CURRENT MONTH CONTENT
   */
  const { data: items = [], isLoading } = useQuery({
    // In week view the range also covers the selected week (it can span two months).
    queryKey: ["content", monthKey, scope.brandId, view === "week" ? format(weekStart, "yyyy-MM-dd") : "month", campaign ? "campaign" : "routine"],
    enabled: !scope.loading,

    queryFn: async () => {
      const base = supabase
        .from("content_items")
        .select("*")
        .match(brandFilter)
        .eq("calendar_hidden", false);
      const { data, error } = await (campaign ? base.eq("style_meta->>campaign", "true") : base.or(NOT_CAMPAIGN))
        .gte(
          "scheduled_date",
          format(view === "week" && weekStart < monthStart ? weekStart : monthStart, "yyyy-MM-dd"),
        )
        .lte(
          "scheduled_date",
          format(view === "week" && weekEnd > monthEnd ? weekEnd : monthEnd, "yyyy-MM-dd"),
        )
        .order("scheduled_time", {
          ascending: true,
        });

      if (error) throw error;

      return data as unknown as ContentItem[];
    },

    refetchInterval: (query) => {
      const current = (query.state.data ?? []) as ContentItem[];

      const VIDEO_TYPES = ["instagram_reel", "youtube_short", "tiktok_video", "product_service_video"];

      const hasRenderingAssets = current.some((item) => {
        if (item.type === "blog") return false;
        if (item.type === "carousel") {
          const slideCount = item.carousel_slides?.length ?? 0;
          const imageCount = (item.carousel_image_urls ?? []).filter(Boolean).length;
          return imageCount < slideCount;
        }
        if (VIDEO_TYPES.includes(item.type)) {
          // Thumbnail still needs to render, or the video itself is
          // actively generating. Don't poll forever just because video
          // generation is paused (video_status stays "none" indefinitely
          // in that case) — "Ready · video paused" is the resting state.
          return !item.image_url || item.video_status === "generating";
        }
        return !item.image_url;
      });

      return hasRenderingAssets ? 15000 : false;
    },
  });

  // Has this week already been generated? (any content for the brand in Mon-Sun)
  const { data: weekGenerated = false } = useQuery({
    queryKey: ["content", monthKey, "weekgen", scope.brandId, format(targetWeekStart, "yyyy-MM-dd"), campaign ? "campaign" : "routine"],
    enabled: !scope.loading,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("content_items")
        .select("id", { count: "exact", head: true })
        .match(brandFilter)
        .eq("calendar_hidden", false)
        .or(NOT_CAMPAIGN)
        .gte("scheduled_date", format(targetWeekStart, "yyyy-MM-dd"))
        .lte("scheduled_date", format(targetWeekEnd, "yyyy-MM-dd"));
      if (error) throw error;
      return (count ?? 0) > 0;
    },
  });

  /*
   * CURRENT GENERATION JOB
   */
  // Every open job of the month (routine and campaign). The background pump below works on whichever is open;
  // each calendar only SHOWS its own kind.
  const { data: openJobs = [] } = useQuery({
    queryKey: ["generation-job", monthKey, scope.brandId],
    enabled: !scope.loading,

    queryFn: async () => {
      const { data, error } = await supabase
        .from("content_generation_jobs")
        .select(
          "id, status, days_done, days_total, error, content_plan",
        )
        .match(brandFilter)
        .eq("month", monthKey)
        .in("status", ["pending", "running"]);

      if (error) throw error;

      return (data ?? []) as unknown as Array<{ id: string; status: string; days_done: number; days_total: number; error: string | null; content_plan: unknown }>;
    },

    refetchInterval: (query) =>
      (query.state.data ?? []).length ? 10000 : 30000,
  });
  const activeJob = openJobs[0] ?? null;
  const modeJob = openJobs.find((j) => isCampaignPlan(j.content_plan) === campaign) ?? null;

  /*
   * Refresh calendar while generation is running.
   */
  /*
  * ============================================================
  * BACKGROUND GENERATION PUMP
  * ============================================================
  *
  * queueMonthGeneration() creates the job and immediately
  * returns.
  *
  * This effect actually processes the queued generation.
  *
  * It runs one server-side generation batch at a time.
  *
  * The browser does NOT wait for the entire month.
  */
  useEffect(() => {
    if (!activeJob) {
      return;
    }

    let cancelled = false;

    let timer:
      ReturnType<typeof setTimeout> |
      undefined;

    const processNextBatch =
      async () => {
        if (
          cancelled ||
          processingGeneration.current
        ) {
          return;
        }

        processingGeneration.current =
          true;

        try {
          const result =
            await processGenerationQueueNow();

          /*
          * Immediately refresh the calendar.
          *
          * Rendering → Ready happens here because
          * the worker updates the existing DB rows.
          */
          await queryClient.invalidateQueries({
            queryKey: [
              "content",
              monthKey,
            ],
          });

          /*
          * Refresh generation progress.
          */
          await queryClient.invalidateQueries({
            queryKey: [
              "generation-job",
              monthKey,
            ],
          });

          /*
          * Stop if generation was cancelled
          * by Refresh Calendar.
          */
          if (
            result?.cancelled
          ) {
            return;
          }

          /*
          * Stop on generation error.
          *
          * The server job will be marked failed.
          */
          if (
            result?.error
          ) {
            toast.error(
              result.error,
            );

            return;
          }

          /*
          * If another batch is still pending,
          * process it shortly.
          */
          if (
            result?.generated &&
            !cancelled
          ) {
            timer =
              setTimeout(
                processNextBatch,
                500,
              );
          }
        } catch (error) {
          if (
            !cancelled
          ) {
            toast.error(
              error instanceof Error
                ? error.message
                : "Background generation failed.",
            );
          }
        } finally {
          processingGeneration.current =
            false;
        }
      };

    void processNextBatch();

    return () => {
      cancelled = true;

      if (timer) {
        clearTimeout(timer);
      }

      processingGeneration.current =
        false;
    };
  }, [
    activeJob?.id,
    monthKey,
    queryClient,
  ]);

  /*
   * ============================================================
   * BACKGROUND MEDIA PUMP
   * ============================================================
   *
   * processGenerationQueueNow() (above) only writes text fields
   * (title/caption/body/image_prompt/etc) — it never renders the actual
   * image or video. That's processVideoQueueNow()'s job (it also
   * handles single-image types and carousel slides despite the name),
   * and until now nothing on the client ever called it. Text-only
   * generation would finish, the generation job would go from
   * "running" to "completed", the effect above would stop firing
   * (it's gated on activeJob existing) — and any item still missing
   * its image/video would just sit at "Preparing the visual..."
   * forever, since nothing was left polling to render it.
   *
   * This effect is independent of activeJob on purpose: media can
   * still be missing well after the text-generation job is long done,
   * and it needs to keep being picked up regardless.
   */
  useEffect(() => {
    const hasRenderingAssets = items.some((item) => {
      if (item.type === "blog") return false;
      if (item.type === "carousel") {
        const slideCount = item.carousel_slides?.length ?? 0;
        const imageCount = (item.carousel_image_urls ?? []).filter(Boolean).length;
        return imageCount < slideCount;
      }
      const VIDEO_TYPES = ["instagram_reel", "youtube_short", "tiktok_video", "product_service_video"];
      if (VIDEO_TYPES.includes(item.type)) {
        return !item.image_url || item.video_status === "generating";
      }
      return !item.image_url;
    });

    if (!hasRenderingAssets) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const processNextMediaBatch = async () => {
      if (cancelled || processingMedia.current) return;
      processingMedia.current = true;

      try {
        await processVideoQueueNow();
        await queryClient.invalidateQueries({ queryKey: ["content", monthKey] });
      } catch (error) {
        if (!cancelled) {
          console.error("Media generation failed:", error);
        }
      } finally {
        processingMedia.current = false;
        if (!cancelled) {
          // Keep polling — there may be more items still missing media,
          // or new ones queued after this batch started.
          timer = setTimeout(processNextMediaBatch, 2000);
        }
      }
    };

    void processNextMediaBatch();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      processingMedia.current = false;
    };
  }, [items, monthKey, queryClient]);

    /*
    * Prefetch media URLs.
    */
    useEffect(() => {
      if (!items.length) return;

      void prefetchMediaUrls(
        items.flatMap((item) => [
          item.image_url,
          item.video_url,
          ...(item.carousel_image_urls ?? []),
        ]),
      );
    }, [items]);

    /*
    * GROUP CONTENT BY DATE
    */
    const byDate = useMemo(() => {
      const map = new Map<string, ContentItem[]>();

      items.forEach((item) => {
        const list = map.get(item.scheduled_date) ?? [];

        list.push(item);

        map.set(item.scheduled_date, list);
      });

      return map;
    }, [items]);

    // Items of the selected week and how many sit in each review tab.
    const weekItems = useMemo(() => {
      const from = format(weekStart, "yyyy-MM-dd");
      const to = format(weekEnd, "yyyy-MM-dd");
      return items.filter((i) => i.scheduled_date >= from && i.scheduled_date <= to);
    }, [items, weekStart, weekEnd]);
    const reviewCounts = useMemo(() => {
      const c: Record<ReviewTab, number> = { generated: 0, reviewed: 0, posted: 0 };
      for (const i of weekItems) c[tabOf(i)] += 1;
      return c;
    }, [weekItems, autopostOn]);
    // Postable cards of the tab being shown (Select all only touches this tab).
    const tabPostable = useMemo(
      () => weekItems.filter((i) => tabOf(i) === reviewTab && canPostNow(i)),
      [weekItems, reviewTab, autopostOn, todayKey, isRoot],
    );
    const selectedItems = useMemo(
      () => items.filter((i) => selectedIds.has(i.id) && canPostNow(i)),
      [items, selectedIds, autopostOn, todayKey, isRoot],
    );

    async function finishReview(item: ContentItem) {
      if (isFailedItem(item)) {
        toast.error("This card failed to generate. Delete it and generate again.");
        return;
      }
      setFinishing(true);
      const { error } = await supabase
        .from("content_items")
        .update({ reviewed_at: new Date().toISOString() } as never)
        // Weekly repeats of a card are the same content, so reviewing the card reviews them too.
        .or(`id.eq.${item.id},and(repeat_of.eq.${item.id},reviewed_at.is.null)`);
      setFinishing(false);
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("Review finished — moved to “Reviewed - Ready to Post”.");
      setDetail(null);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /** Posting schedule: each card goes out on its day at the chosen time (India time); the publishing job posts it. */
    async function scheduleSelected(queue: ContentItem[], slot: string) {
      const failures: string[] = [];
      for (const item of queue) {
        const day = item.scheduled_date >= todayKey ? item.scheduled_date : todayKey;
        const postAt = new Date(`${day}T${slot}:00+05:30`).toISOString();
        const { error } = await supabase
          .from("content_items")
          .update({
            style_meta: { ...(item.style_meta ?? {}), manual_post_at: postAt },
            status: "scheduled",
            enabled: true,
            autopost: true,
          } as never)
          .eq("id", item.id);
        if (error) failures.push(`“${item.title}”: ${error.message}`);
      }
      for (const f of failures) toast.error(f);
      if (failures.length < queue.length) {
        toast.success("Posting schedule is created. Scheduled content will be posted at the scheduled time.");
      }
      setSelectedIds(new Set());
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /**
     * Move the ticked cards (and their repeats) to the earliest chosen week, keeping each card's weekday.
     * Every further chosen week gets a copy of the same cards (a repeat stays attached to its copied original).
     */
    async function moveSelected(weekStarts: string[]) {
      const weeks = [...weekStarts].sort();
      if (weeks.length === 0) return;
      const chosen = items.filter((i) => selectedIds.has(i.id) && !isFailedItem(i));
      let skippedPosted = 0;
      const groups: Array<{ root: ContentItem; members: ContentItem[] }> = [];
      const seen = new Set<string>();
      for (const item of chosen) {
        if (item.status === "posted") {
          skippedPosted += 1;
          continue;
        }
        if (seen.has(item.id)) continue;
        const members = [item, ...items.filter((r) => r.repeat_of === item.id && r.status !== "posted" && !seen.has(r.id))];
        for (const m of members) seen.add(m.id);
        groups.push({ root: item, members });
      }
      if (groups.length === 0) {
        toast.info(skippedPosted ? "Posted cards cannot be moved." : "Nothing to move.");
        setMoveOpen(false);
        return;
      }
      const shiftFor = (root: ContentItem, week: string) => {
        const weekday = (parseISO(root.scheduled_date).getDay() + 6) % 7; // 0 = Monday
        return differenceInCalendarDays(addDays(parseISO(week), weekday), parseISO(root.scheduled_date));
      };
      const withoutPostTime = (meta: ContentItem["style_meta"]) => {
        const { manual_post_at: _drop, ...rest } = (meta ?? {}) as Record<string, unknown>;
        void _drop;
        return rest; // a posting time set for the old day no longer applies
      };
      setMoving(true);
      let moved = 0;
      let copied = 0;
      // 1) The cards themselves go to the earliest week.
      for (const g of groups) {
        const shift = shiftFor(g.root, weeks[0]!);
        for (const m of g.members) {
          const { error } = await supabase
            .from("content_items")
            .update({
              scheduled_date: format(addDays(parseISO(m.scheduled_date), shift), "yyyy-MM-dd"),
              style_meta: withoutPostTime(m.style_meta),
            } as never)
            .eq("id", m.id);
          if (error) toast.error(`“${m.title}”: ${error.message}`);
          else moved += 1;
        }
      }
      // 2) A copy for each further week.
      const NOT_COPIED = ["id", "created_at", "updated_at", "posted_at", "impressions", "clicks", "engagements", "metrics_updated_at", "published_channels", "publish_attempts", "video_job_id"];
      for (const week of weeks.slice(1)) {
        const rows: Array<Record<string, unknown>> = [];
        for (const g of groups) {
          const shift = shiftFor(g.root, week);
          const newId = new Map<string, string>(g.members.map((m) => [m.id, crypto.randomUUID()]));
          for (const m of g.members) {
            const row: Record<string, unknown> = { ...(m as unknown as Record<string, unknown>) };
            for (const k of NOT_COPIED) delete row[k];
            row["id"] = newId.get(m.id);
            row["scheduled_date"] = format(addDays(parseISO(m.scheduled_date), shift), "yyyy-MM-dd");
            row["style_meta"] = withoutPostTime(m.style_meta);
            row["status"] = "scheduled";
            row["repeat_of"] = m.repeat_of ? (newId.get(m.repeat_of) ?? null) : null;
            rows.push(row);
          }
        }
        if (rows.length === 0) continue;
        const { error } = await supabase.from("content_items").insert(rows as never);
        if (error) toast.error(`Copy to week of ${format(parseISO(week), "d MMM")}: ${error.message}`);
        else copied += rows.length;
      }
      setMoving(false);
      setMoveOpen(false);
      setSelectedIds(new Set());
      if (moved) {
        toast.success(
          `Moved ${moved} card${moved === 1 ? "" : "s"} to the week of ${format(parseISO(weeks[0]!), "d MMM yyyy")}` +
            (copied ? ` and placed ${copied} cop${copied === 1 ? "y" : "ies"} in ${weeks.length - 1} more week${weeks.length === 2 ? "" : "s"}.` : "."),
        );
      }
      if (skippedPosted) toast.info(`${skippedPosted} posted card${skippedPosted === 1 ? " was" : "s were"} not moved.`);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /**
     * Copy the ticked cards (with their repeats) into each chosen week, on the same weekday. The originals stay
     * where they are. A copy keeps its text, picture, video and review state, so it lands in the same tab; a
     * posted card's copy is a fresh, unposted card (it goes to Reviewed - ready to Post).
     */
    async function copySelected(weekStarts: string[]) {
      const weeks = [...weekStarts].sort();
      if (weeks.length === 0) return;
      const chosen = items.filter((i) => selectedIds.has(i.id) && !isFailedItem(i));
      if (chosen.length === 0) {
        toast.info("Nothing to copy.");
        setCopyOpen(false);
        return;
      }
      const groups: Array<{ root: ContentItem; members: ContentItem[] }> = [];
      const seen = new Set<string>();
      for (const item of chosen) {
        if (seen.has(item.id)) continue;
        const members = [item, ...items.filter((r) => r.repeat_of === item.id && !seen.has(r.id))];
        for (const m of members) seen.add(m.id);
        groups.push({ root: item, members });
      }
      const NOT_COPIED = ["id", "created_at", "updated_at", "posted_at", "impressions", "clicks", "engagements", "metrics_updated_at", "published_channels", "publish_attempts", "video_job_id"];
      setMoving(true);
      let copied = 0;
      for (const week of weeks) {
        const rows: Array<Record<string, unknown>> = [];
        for (const g of groups) {
          const weekday = (parseISO(g.root.scheduled_date).getDay() + 6) % 7;
          const shift = differenceInCalendarDays(addDays(parseISO(week), weekday), parseISO(g.root.scheduled_date));
          const newId = new Map<string, string>(g.members.map((m) => [m.id, crypto.randomUUID()]));
          for (const m of g.members) {
            const row: Record<string, unknown> = { ...(m as unknown as Record<string, unknown>) };
            for (const k of NOT_COPIED) delete row[k];
            const { manual_post_at: _drop, ...meta } = (m.style_meta ?? {}) as Record<string, unknown>;
            void _drop;
            row["id"] = newId.get(m.id);
            row["scheduled_date"] = format(addDays(parseISO(m.scheduled_date), shift), "yyyy-MM-dd");
            row["style_meta"] = meta;
            row["status"] = "scheduled";
            row["calendar_hidden"] = false;
            row["repeat_of"] = m.repeat_of ? (newId.get(m.repeat_of) ?? null) : null;
            rows.push(row);
          }
        }
        if (rows.length === 0) continue;
        const { error } = await supabase.from("content_items").insert(rows as never);
        if (error) toast.error(`Copy to week of ${format(parseISO(week), "d MMM")}: ${error.message}`);
        else copied += rows.length;
      }
      setMoving(false);
      setCopyOpen(false);
      setSelectedIds(new Set());
      if (copied) toast.success(`Copied ${copied} card${copied === 1 ? "" : "s"} to ${weeks.length} week${weeks.length === 1 ? "" : "s"}. The originals stay where they are.`);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /** Remove the ticked cards from the calendar. They are hidden, not deleted: they stay in the Content Library. */
    async function removeSelected() {
      const chosen = selectedItems;
      if (chosen.length === 0) return;
      const yes = await askPost(
        "Remove from Calendar",
        `${chosen.length} selected card${chosen.length === 1 ? "" : "s"} will be removed from the calendar and will not post. ${chosen.length === 1 ? "It stays" : "They stay"} in the Content Library.`,
        { cancel: "Cancel", confirm: "Remove" },
      );
      if (!yes) return;
      const { error } = await supabase
        .from("content_items")
        .update({ calendar_hidden: true, enabled: false, autopost: false } as never)
        .in("id", chosen.map((c) => c.id));
      if (error) {
        toast.error(`Could not remove: ${error.message}`);
        return;
      }
      setSelectedIds(new Set());
      setDetail(null);
      toast.success(`Removed ${chosen.length} card${chosen.length === 1 ? "" : "s"} from the calendar. ${chosen.length === 1 ? "It is" : "They are"} still in the Content Library.`);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /** Dragging a card onto another day of this week leaves the card where it is and creates a copy on that day. */
    async function dropCopy(itemId: string, dateKey: string) {
      const item = items.find((i) => i.id === itemId);
      if (!item || item.scheduled_date === dateKey) return;
      const NOT_COPIED = ["id", "created_at", "updated_at", "posted_at", "impressions", "clicks", "engagements", "metrics_updated_at", "published_channels", "publish_attempts", "video_job_id"];
      const row: Record<string, unknown> = { ...(item as unknown as Record<string, unknown>) };
      for (const k of NOT_COPIED) delete row[k];
      const { manual_post_at: _drop, ...meta } = (item.style_meta ?? {}) as Record<string, unknown>;
      void _drop;
      row["id"] = crypto.randomUUID();
      row["scheduled_date"] = dateKey;
      row["style_meta"] = meta;
      row["status"] = "scheduled";
      row["calendar_hidden"] = false;
      row["repeat_of"] = null;
      const { error } = await supabase.from("content_items").insert(row as never);
      if (error) {
        toast.error(`Could not copy the card: ${error.message}`);
        return;
      }
      toast.success(`Copied to ${format(parseISO(dateKey), "EEEE d MMM")}${item.status === "posted" ? " (in Reviewed - Ready to Post)" : ""}. The original stays on its day.`);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    async function postSelected() {
      const queue = selectedItems;
      if (queue.length === 0) return;
      // Not reviewed yet (only the owner account can select such cards): ask before anything else.
      const unreviewed = queue.filter((q) => q.status !== "posted" && !q.reviewed_at).length;
      if (unreviewed > 0) {
        const go = await askPost(
          "Content is not reviewed",
          `${unreviewed === queue.length ? "" : `${unreviewed} of the ${queue.length} selected cards are not reviewed. `}${POST_WITHOUT_REVIEW_TEXT}`,
          { cancel: "Cancel", confirm: "Continue" },
        );
        if (!go) return;
        // Legal record of this choice. If it cannot be saved, nothing is posted.
        try {
          await recordConsent({ data: { itemIds: queue.filter((q) => q.status !== "posted" && !q.reviewed_at).map((q) => q.id) } });
        } catch (error) {
          toast.error(`Your consent could not be recorded, so nothing was posted. ${error instanceof Error ? error.message : ""}`.trim());
          return;
        }
      }
      const reposts = queue.filter((q) => q.status === "posted").length;
      const what = reposts === queue.length ? "again" : "now";
      const yes = await askPost(
        "Do you really want to post?",
        `${queue.length} piece${queue.length === 1 ? "" : "s"} will be published ${what} to your connected handles${reposts ? ` (${reposts} already posted before, so it will be a repost)` : ""}.`,
      );
      if (!yes) return;
      // Cards not yet posted: pick when they go out. Reposts ("Post again") still go out straight away.
      if (queue.every((q) => q.status !== "posted")) {
        const timing = await askTiming({ count: queue.length, dates: queue.map((q) => q.scheduled_date) });
        if (timing === null) return;
        if (timing !== "now") {
          await scheduleSelected(queue, timing);
          return;
        }
      }
      setPostProgress({ done: 0, total: queue.length });
      const done: string[] = [];
      for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i]!;
        const allowed = CHANNELS_BY_TYPE[item.type] ?? [];
        const chosen = (item.platforms ?? []).filter((c) => allowed.includes(c));
        try {
          const { results } = await publishItem({
            data: { itemId: item.id, channels: chosen.length ? chosen : allowed, repost: item.status === "posted" },
          });
          const failed = results.filter((r) => !r.ok);
          for (const f of failed) toast.error(`“${item.title}” → ${f.channel}: ${f.error}`);
          if (results.some((r) => r.ok && !r.manual)) toast.success(`Posted “${item.title}”`);
          if (failed.length === 0) done.push(item.id);
        } catch (error) {
          toast.error(`“${item.title}”: ${error instanceof Error ? error.message : "Could not post"}`);
        }
        setPostProgress({ done: i + 1, total: queue.length });
      }
      setPostProgress(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of done) next.delete(id);
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ["content"] });
    }

    /*
    * GENERATE MONTH
    *
    * IMPORTANT:
    * The server now ONLY queues the job.
    * It does NOT wait for AI generation.
    */
    async function generateMonth() {
      if (queueing || activeJob || refreshing) return;

      if (weekGenerated && !isRoot) {
        toast.info(
          targetIsCurrent
            ? "Content for Current week is already Generated."
            : "Content for this week is already Generated.",
        );
        return;
      }

      const monthDays = eachDayOfInterval({
        start: targetWeekStart,
        end: targetWeekEnd,
      }).map((day) => format(day, "yyyy-MM-dd"));

      // No plan (never had one, or it expired) and no one-time pass: go to the Plan page.
      try {
        const planStatus = await queryClient.fetchQuery({
          queryKey: ["plan-status"],
          queryFn: () => getPlanStatus(),
          staleTime: 0,
        });
        const noPlan = planStatus.state === "none" || planStatus.state === "expired";
        if (noPlan && !planStatus.isRoot && !planStatus.oneTime) {
          toast.info("Choose a plan, or pay once to generate this week's content.");
          void navigate({ to: "/plan" });
          return;
        }
      } catch {
        // Could not check; the server still enforces the plan below.
      }

      setQueueing(true);

      try {
        const result = await queueMonthGeneration({
          data: {
            month: format(targetWeekStart, "yyyy-MM"),
            weekStart: format(targetWeekStart, "yyyy-MM-dd"),
            dates: monthDays,
            ...(scope.brandId ? { brandId: scope.brandId } : {}),
          },
        });

        await queryClient.invalidateQueries({
          queryKey: ["content", monthKey],
        });

        await queryClient.invalidateQueries({
          queryKey: ["generation-job", monthKey],
        });

        toast.success(
          result?.queued
            ? `${result.queued} days queued for the week of ${format(targetWeekStart, "d MMM")}. Generation will continue in the background.`
            : `Generation queued for the week of ${format(targetWeekStart, "d MMM")}.`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not start generation.";
        toast.error(message);
        if (/upgrade plan|plan has expired|one-time generation has already/i.test(message)) {
          void navigate({ to: "/plan" });
        }
      } finally {
        setQueueing(false);
      }
    }

  /*
   * REFRESH CALENDAR
   *
   * Deletes:
   *  - current month's generated content
   *  - current month's generation job
   *
   * It does NOT delete:
   *  - Brand Profile
   *  - social connections
   *  - other months
   *  - account data
   */
  async function refreshCalendar() {
    if (refreshing || view !== "week") return;

    const label = `${format(targetWeekStart, "d MMM")} – ${format(targetWeekEnd, "d MMM yyyy")}`;
    const confirmed = window.confirm(
      `Clear the calendar for ${label}?\n\nThe content is NOT deleted: it stays in the Content Library. The week becomes empty and "Generate Content" is enabled again.`,
    );
    if (!confirmed) return;

    setRefreshing(true);
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) {
        throw new Error("Your login session could not be verified.");
      }

      // Stop any generation job for this week.
      const { data: monthJobs, error: jobReadError } = await supabase
        .from("content_generation_jobs")
        .select("id, content_plan")
        .eq("user_id", userData.user.id)
        .match(brandFilter)
        .eq("month", format(targetWeekStart, "yyyy-MM"));
      if (jobReadError) throw new Error(`Could not clear generation job: ${jobReadError.message}`);
      const routineJobIds = ((monthJobs ?? []) as unknown as Array<{ id: string; content_plan: unknown }>).filter((j) => !isCampaignPlan(j.content_plan)).map((j) => j.id);
      if (routineJobIds.length) {
        const { error: jobError } = await supabase.from("content_generation_jobs").delete().in("id", routineJobIds);
        if (jobError) throw new Error(`Could not clear generation job: ${jobError.message}`);
      }

      // Hide (not delete) this week's content from the calendar. It stays in the database and the Library.
      const { error: hideError } = await supabase
        .from("content_items")
        .update({ calendar_hidden: true, enabled: false, autopost: false } as never)
        .eq("user_id", userData.user.id)
        .match(brandFilter)
        .or(NOT_CAMPAIGN)
        .gte("scheduled_date", format(targetWeekStart, "yyyy-MM-dd"))
        .lte("scheduled_date", format(targetWeekEnd, "yyyy-MM-dd"));
      if (hideError) throw new Error(`Could not clear the calendar: ${hideError.message}`);

      setOpenDay(null);
      setDetail(null);
      await queryClient.invalidateQueries({ queryKey: ["content"] });
      await queryClient.invalidateQueries({ queryKey: ["generation-job"] });
      await queryClient.refetchQueries({ queryKey: ["content"] });

      toast.success(`${label} calendar cleared. The content is still in the Content Library.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not refresh calendar.");
    } finally {
      setRefreshing(false);
    }
  }

  /*
   * POST CONTENT
   */
  function postContent() {
    // Posting is a manual, per-card choice: open this week's "Reviewed - Ready to Post" tab,
    // where cards are ticked and published with "Post now".
    const thisWeek = startOfWeek(new Date(), { weekStartsOn: 1 });
    setWeekStart(thisWeek);
    setCursor(startOfMonth(thisWeek));
    setView("week");
    setReviewTab(autopostOn ? "generated" : "reviewed");
  }

  /*
   * ENABLE / DISABLE DAY
   */
  async function toggleDay(
    date: string,
    enabled: boolean,
  ) {
    const { error } = await supabase
      .from("content_items")
      .update({ enabled })
      .eq("scheduled_date", date)
      .or(campaign ? "style_meta->>campaign.eq.true" : NOT_CAMPAIGN);

    if (error) {
      toast.error(error.message);
      return;
    }

    toast.success(
      enabled
        ? "Day enabled"
        : "Day disabled",
    );

    await queryClient.invalidateQueries({
      queryKey: ["content", monthKey],
    });
  }

  const dayItems = openDay
    ? byDate.get(openDay) ?? []
    : [];

  /*
   * Keep opened detail synchronized with database.
   */
  useEffect(() => {
    if (!detail) return;

    const refreshed = items.find(
      (item) => item.id === detail.id,
    );

    if (refreshed) {
      setDetail(refreshed);
    }
  }, [items, detail]);

  return (
    <div className="space-y-3">

      {/* ====================================================== */}
      {/* HEADER */}
      {/* ====================================================== */}

      {campaign && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5">
          <p className="font-display text-base font-semibold">My Campaign Calendar</p>
          <p className="text-xs text-muted-foreground">
            Campaign content only. Your routine Content Calendar is separate and is never changed by a campaign.
          </p>
        </div>
      )}

      {/* Stays pinned to the very top while the calendar scrolls (below the slim bar on small screens). */}
      <div className="sticky top-12 z-20 -mx-4 -mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border bg-background px-4 pb-1.5 pt-2 sm:-mx-6 sm:px-6 lg:top-0">

        <div>
          <h1 className="whitespace-nowrap text-lg font-bold">
            Content Calendar
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">

          {/* Month / Week toggle */}
          <div className="inline-flex rounded-md border border-border p-0.5">
            {(["month", "week"] as const).map((v) => (
              <Button
                key={v}
                type="button"
                size="sm"
                variant={view === v ? "default" : "ghost"}
                className="h-7 px-2.5 text-xs capitalize"
                onClick={() => {
                  if (v === "week" && view !== "week") {
                    // Show the week containing today when it is in the visible month, else the month's first week.
                    const today = new Date();
                    setWeekStart(
                      isSameMonth(today, cursor)
                        ? startOfWeek(today, { weekStartsOn: 1 })
                        : startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }),
                    );
                  }
                  setView(v);
                }}
              >
                {v === "month" ? "Monthly" : "Weekly"}
              </Button>
            ))}
          </div>

          {/* Previous */}
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => {
              if (view === "week") {
                const next = addDays(weekStart, -7);
                setWeekStart(next);
                setCursor(startOfMonth(next));
              } else setCursor(addMonths(cursor, -1));
            }}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>

          {/* Current period */}
          <span className="min-w-[9.5rem] whitespace-nowrap text-center font-display text-sm font-semibold">
            {view === "week" ? weekLabel : format(cursor, "MMMM yyyy")}
          </span>

          {/* Next */}
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => {
              if (view === "week") {
                const next = addDays(weekStart, 7);
                setWeekStart(next);
                setCursor(startOfMonth(next));
              } else setCursor(addMonths(cursor, 1));
            }}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>

          {/* Back to the current week / month */}
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={goToToday}>
            Today
          </Button>

          {/* Generate (routine calendar only: a campaign is queued with the Campaign button) */}
          {!campaign && (
          <Button
            size="sm"
            className="h-8 text-xs"
            onClick={() => setConfirmGenerate(true)}
            // Disabled once this week has content (hover shows why); Refresh Calendar re-enables it.
            title={
              weekGenerated && !isRoot
                ? targetIsCurrent
                  ? "Content for Current week is already Generated"
                  : "Content for this week is already Generated"
                : undefined
            }
            disabled={
              queueing ||
              Boolean(activeJob) ||
              refreshing ||
              (!isRoot && (targetIsPast || weekGenerated))
            }
          >
            {queueing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}

            {queueing
              ? "Queueing…"
              : modeJob
                ? `Generating ${
                    modeJob.days_done
                  }/${modeJob.days_total}`
                : "Generate Content"}
          </Button>
          )}

          {/* CAMPAIGN MODE (owner account only, on the campaign calendar) */}
          {isRoot && campaign && (
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setCampaignOpen(true)}>
              Campaign
            </Button>
          )}

          {/* POST CONTENT */}
          <Button
            size="sm"
            className="h-8 text-xs"
            variant="secondary"
            onClick={postContent}
            disabled={
              posting ||
              refreshing
            }
          >
            {posting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}

            {posting
              ? "Posting…"
              : "Post Content"}
          </Button>

          {/* REFRESH CALENDAR — testing tool, not shown in Production */}
          {!campaign && !IS_PRODUCTION_APP && view === "week" && (
          <Button
            size="sm"
            className="h-8 text-xs"
            variant="outline"
            onClick={refreshCalendar}
            disabled={
              refreshing ||
              queueing ||
              Boolean(activeJob)
            }
          >
            {refreshing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}

            {refreshing
              ? "Refreshing…"
              : "Refresh Calendar"}
          </Button>
          )}

        </div>
      </div>

      {/* ====================================================== */}
      {/* GENERATION STATUS */}
      {/* ====================================================== */}

      {modeJob && (
        <div className="rounded-lg border border-border bg-card px-4 py-3">

          <p className="text-sm font-medium">
            {campaign ? "Your campaign is being generated in the background." : "Content generation is running in the background."}
          </p>

          <p className="mt-1 text-sm text-muted-foreground">
            Progress:{" "}
            {modeJob.days_done} /{" "}
            {modeJob.days_total} days
          </p>

          {modeJob.error && (
            <p className="mt-1 text-sm text-destructive">
              Last error: {modeJob.error}
            </p>
          )}

        </div>
      )}

      {view === "week" && (
        <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(autopostOn
              ? [{ id: "generated" as ReviewTab, label: "Generated - Ready to Autopost" }]
              : REVIEW_TABS
            ).map((t) => (
              <span key={t.id} className="relative">
                <Button
                  type="button"
                  size="sm"
                  variant={reviewTab === t.id ? "default" : "outline"}
                  className="rounded-full"
                  onClick={() => { setReviewTab(t.id); if (t.id === "reviewed") setRoboDone(true); }}
                >
                  {t.label} ({reviewCounts[t.id]})
                </Button>
                {t.id === "reviewed" && !autopostOn && (
                  <RoboNudge count={reviewCounts.reviewed} active={reviewTab !== "reviewed" && !roboDone} onDismiss={() => setRoboDone(true)} />
                )}
              </span>
            ))}
          </div>
          {(((reviewTab === "reviewed" || reviewTab === "posted") && !autopostOn) || isRoot) && (
            <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={tabPostable.length === 0 || postProgress !== null}
              onClick={() => {
                const ids = tabPostable.map((i) => i.id);
                const allSelected = ids.length > 0 && ids.every((id) => selectedIds.has(id));
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  for (const id of ids) {
                    if (allSelected) next.delete(id);
                    else next.add(id);
                  }
                  return next;
                });
              }}
            >
              {tabPostable.length > 0 && tabPostable.every((i) => selectedIds.has(i.id))
                ? "Clear selection"
                : "Select all"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void removeSelected()} disabled={selectedIds.size === 0 || postProgress !== null}>
              <Trash2 className="mr-2 h-4 w-4" />
              Remove from Calendar
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMoveOpen(true)} disabled={selectedIds.size === 0 || postProgress !== null}>
              <CalendarDays className="mr-2 h-4 w-4" />
              Move to
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)} disabled={selectedIds.size === 0 || postProgress !== null}>
              <Copy className="mr-2 h-4 w-4" />
              Copy to
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShareOpen(true)} disabled={selectedIds.size === 0 || postProgress !== null}>
              <MessageCircle className="mr-2 h-4 w-4" />
              Share on WhatsApp
            </Button>
            <Button size="sm" onClick={() => void postSelected()} disabled={selectedItems.length === 0 || postProgress !== null}>
              {postProgress ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              {postProgress ? `Posting ${postProgress.done}/${postProgress.total}…` : selectedItems.length ? `${reviewTab === "posted" ? "Post again" : "Post now"} (${selectedItems.length})` : reviewTab === "posted" ? "Post again" : "Post now"}
            </Button>
            </div>
          )}
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
            {autopostOn
              ? `Daily content will be posted automatically at ${autopostSlotLabel(autopostSlotOf(me))}.`
              : reviewTab === "reviewed"
                ? "Select the reviewed cards you want and press Post now. They are posted instantly. Nothing posts by itself while Autopost is OFF. Later days' cards can only be posted on their own day."
                : reviewTab === "posted"
                  ? "Tick a posted card and press Post again to publish it once more."
                  : "Review each card and press Finish Review to move it to Reviewed - Ready to Post."}
        </p>
        </>
      )}

      {/* ====================================================== */}
      {/* CALENDAR */}
      {/* ====================================================== */}

      <div className={`surface mt-2 overflow-x-auto overflow-y-hidden ${view === "month" ? "flex h-[calc(100vh-5.5rem)] flex-col" : ""}`}>

        <div className="grid min-w-[44rem] grid-cols-7 border-b border-border bg-card">

          {DOW.map((day, i) => (
            <div
              key={day}
              className={`border-r border-border px-3 py-2 text-center text-xs uppercase tracking-wide ${
                view === "week" && isToday(weekDays[i]!) ? "font-semibold text-primary" : "text-muted-foreground"
              }`}
            >
              {day}
              {view === "week" ? ` ${format(weekDays[i]!, "d MMM")}` : ""}
            </div>
          ))}

        </div>

        {isLoading ? (
          <div className="flex h-72 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : view === "week" ? (
          <div className="grid min-w-[44rem] grid-cols-7">
            {weekDays.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const list = (byDate.get(key) ?? []).filter((i) => tabOf(i) === reviewTab);
              return (
                <div
                  key={key}
                  className={`min-h-[8rem] min-w-0 border-b border-r border-border p-1.5 transition-colors ${dropDay === key ? "bg-primary/10 ring-1 ring-inset ring-primary" : ""}`}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes("text/x-loviza-card")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (dropDay !== key) setDropDay(key); } }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDay((d) => (d === key ? null : d)); }}
                  onDrop={(e) => { const id = e.dataTransfer.getData("text/x-loviza-card"); setDropDay(null); if (id) { e.preventDefault(); void dropCopy(id, key); } }}
                >
                  <div className="space-y-1.5">
                    {list.length === 0 && (
                      <p className="pt-6 text-center text-[11px] text-muted-foreground">
                        {reviewTab === "generated" ? (autopostOn ? "Nothing scheduled" : "Nothing to review") : reviewTab === "reviewed" ? "None reviewed" : "Nothing posted"}
                      </p>
                    )}
                    {list.map((item) => {
                      const raw = item.image_url ?? item.carousel_image_urls?.[0] ?? null;
                      const thumb = cachedMediaUrl(raw) ?? raw;
                      const rendering = item.status === "draft";
                      const isSelected = selectedIds.has(item.id);
                      return (
                        <div
                          key={item.id}
                          draggable={!rendering}
                          onDragStart={(e) => { e.dataTransfer.setData("text/x-loviza-card", item.id); e.dataTransfer.effectAllowed = "copy"; }}
                          onDragEnd={() => setDropDay(null)}
                          className={`relative overflow-hidden rounded-lg border transition-colors hover:border-primary/50 ${rendering ? "" : "cursor-grab active:cursor-grabbing"} ${
                            isSelected ? "border-primary ring-1 ring-primary" : "border-border"
                          }`}
                        >
                          <button type="button" onClick={() => setDetail(item)} className="block w-full text-left">
                            <div className="relative h-[clamp(3rem,calc(50vh-10rem),12rem)] w-full bg-muted/20">
                              {thumb ? (
                                <img src={thumb} alt={item.title} className="h-full w-full object-cover object-[50%_72%]" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                                  {rendering ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImageOff className="h-5 w-5" />}
                                </div>
                              )}
                            </div>
                            <div className="px-1.5 pb-0.5 pt-1">
                              <p className="line-clamp-1 text-[11px] font-medium leading-snug" title={item.title}>{item.title}</p>
                            </div>
                          </button>

                          {/* Network logo on the left (hover shows the posting time), action on the right */}
                          <div className="flex items-center justify-between px-1.5 pb-1.5">
                            <PlatformIcon type={item.type} />
                            {reviewTab === "generated" && autopostOn && item.status === "posted" && (
                              <Badge className="bg-success text-[10px] text-success-foreground">Posted</Badge>
                            )}
                            {reviewTab === "generated" && !autopostOn && isFailedItem(item) && (
                              <Badge variant="destructive" className="text-[10px]">Failed</Badge>
                            )}
                            {reviewTab === "generated" && !autopostOn && !isFailedItem(item) && (
                              <Button size="sm" className="h-6 px-2 text-[11px]" disabled={rendering} onClick={() => setDetail(item)}>
                                {rendering ? "Generating…" : "Review"}
                              </Button>
                            )}
                            {reviewTab === "reviewed" && (
                              <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-[11px] text-success" onClick={() => setDetail(item)}>
                                <CheckCircle2 className="h-3 w-3" />
                                {canPostNow(item) ? "Ready to Post" : "Posts on its day"}
                              </Button>
                            )}
                            {reviewTab === "posted" && (
                              <Badge className="bg-success text-[10px] text-success-foreground">Posted</Badge>
                            )}
                          </div>

                          {(reviewTab === "reviewed" || reviewTab === "posted" || isRoot) && canPostNow(item) && (
                            <div className="absolute right-1.5 top-1.5 z-10 rounded-md bg-background/80 p-1 shadow-sm backdrop-blur-sm">
                              <Checkbox
                                className="h-5 w-5"
                                checked={isSelected}
                                onCheckedChange={() =>
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(item.id)) next.delete(item.id);
                                    else next.add(item.id);
                                    return next;
                                  })
                                }
                                aria-label={`Select “${item.title}” to post`}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            className="grid min-h-0 min-w-[44rem] flex-1 grid-cols-7"
            style={{ gridTemplateRows: `repeat(${Math.max(1, Math.ceil(days.length / 7))}, minmax(0, 1fr))` }}
          >
            {days.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const list = byDate.get(key) ?? [];
              const outside = !isSameMonth(day, cursor);
              const VIDEO_TYPES = ["instagram_reel", "youtube_short", "tiktok_video", "product_service_video"];
              const failed = list.some((item) => VIDEO_TYPES.includes(item.type) && item.video_status === "failed");
              const shown = list.slice(0, 6);
              // cards share the whole square: one card fills it, two sit side by side, more form a grid
              const cols = shown.length <= 2 ? Math.max(1, shown.length) : shown.length <= 4 ? 2 : 3;

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOpenDay(key)}
                  className={`relative min-h-0 min-w-0 border-b border-r border-border p-1 pt-4 text-left transition-colors hover:bg-accent ${
                    outside ? "opacity-40" : ""
                  } ${failed ? "ring-1 ring-inset ring-destructive/60" : ""}`}
                >
                  <span
                    className={`absolute left-1 top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] leading-none ${
                      isToday(day) ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {format(day, "d")}
                  </span>

                  {shown.length > 0 && (
                    <div
                      className="grid h-full w-full gap-1"
                      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}
                    >
                      {shown.map((item) => {
                        const raw = item.image_url ?? item.carousel_image_urls?.[0] ?? null;
                        const thumb = cachedMediaUrl(raw) ?? raw;
                        return (
                          <div
                            key={item.id}
                            title={item.title}
                            className={`relative min-h-0 overflow-hidden rounded-md border border-border/70 bg-muted/20 ${item.enabled ? "" : "opacity-50"}`}
                          >
                            {thumb ? (
                              <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover object-[50%_72%]" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                                {item.status === "draft" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageOff className="h-3.5 w-3.5" />}
                              </div>
                            )}
                            <span className="absolute bottom-0.5 right-0.5">
                              <PlatformIcon type={item.type} size={16} />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

      </div>

      {/* ====================================================== */}
      {/* DAY DETAILS */}
      {/* ====================================================== */}

      <Sheet
        open={Boolean(openDay)}
        onOpenChange={(open) =>
          !open &&
          setOpenDay(null)
        }
      >

        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">

          <SheetHeader>

            <SheetTitle>
              {openDay
                ? format(
                    parseISO(openDay),
                    "EEEE, d MMMM yyyy",
                  )
                : ""}
            </SheetTitle>

          </SheetHeader>

          {dayItems.length === 0 ? (
            <p className="px-4 text-sm text-muted-foreground">
              Nothing scheduled.
              {campaign ? " Use “Campaign” to queue a campaign." : " Use “Generate Content” to fill this month."}
            </p>
          ) : (
            <div className="space-y-3 px-4 pb-8">

              {dayItems.map(
                (item) => (
                  <button
                    key={item.id}
                    onClick={() =>
                      setDetail(item)
                    }
                    className="w-full rounded-xl border border-border p-3 text-left transition-colors hover:bg-accent"
                  >

                    <div className="flex items-center gap-2">

                      <Badge
                        variant="outline"
                        className={
                          typeStyles[
                            item.type
                          ]
                        }
                      >
                        {item.type}
                      </Badge>

                      {!item.enabled && (
                        <Badge
                          variant="secondary"
                          className="ml-auto"
                        >
                          disabled
                        </Badge>
                      )}

                      {item.status ===
                        "posted" && (
                        <Badge className="ml-auto bg-success text-success-foreground">
                          posted
                        </Badge>
                      )}

                    </div>

                    <p className="mt-2 text-sm font-medium">
                      {item.title}
                    </p>

                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {item.summary ||
                        item.caption}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">

                      {(item.platforms?.length ? item.platforms : [item.type]).map((platform) => (
                        <PlatformLogo key={platform} name={platform} size={18} />
                      ))}

                    </div>

                  </button>
                ),
              )}

            </div>
          )}

        </SheetContent>

      </Sheet>

      {postDialog}
      {timingDialog}
      <MoveToWeekDialog open={moveOpen} onOpenChange={setMoveOpen} count={selectedIds.size} busy={moving} onMove={(w) => void moveSelected(w)} />
      <ShareWhatsAppDialog open={shareOpen} onOpenChange={setShareOpen} items={items.filter((i) => selectedIds.has(i.id) && !isFailedItem(i))} />
      <MoveToWeekDialog mode="copy" open={copyOpen} onOpenChange={setCopyOpen} count={selectedIds.size} busy={moving} onMove={(w) => void copySelected(w)} />
      <AlertDialog open={confirmGenerate} onOpenChange={setConfirmGenerate}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Generate content for {`${format(targetWeekStart, "d MMM")} – ${format(targetWeekEnd, "d MMM yyyy")}`}?</AlertDialogTitle>
            <AlertDialogDescription>
              This writes and creates the posts, images and videos for the week. Keep this tab open until every day finishes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmGenerate(false); void generateMonth(); }}>Continue</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {isRoot && campaign && <CampaignDialog open={campaignOpen} onOpenChange={setCampaignOpen} brandId={scope.brandId} />}
      <ContentDetailDialog
        item={detail}
        {...(view === "week" && !autopostOn ? { onFinishReview: (i: ContentItem) => void finishReview(i), finishing } : {})}
        onOpenChange={(open) =>
          !open &&
          setDetail(null)
        }
      />

    </div>
  );
}