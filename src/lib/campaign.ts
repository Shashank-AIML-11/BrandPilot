/**
 * Campaign mode (root only): a plan of dated cards, each with its own platform, time and topic.
 *
 * The plan travels inside content_generation_jobs.content_plan under CAMPAIGN_KEY, so no new table or
 * column is needed. Pure helpers only (no database, no server imports), so they are safe to test and to
 * use from the browser.
 */
export const CAMPAIGN_KEY = "__campaign";

/** Formats a campaign card can use (carousels stay off: they need several AI images each). */
export const CAMPAIGN_TYPES = [
  { value: "linkedin_post", label: "LinkedIn post" },
  { value: "instagram_post", label: "Instagram post" },
  { value: "instagram_reel", label: "Instagram Reel" },
  { value: "facebook_post", label: "Facebook post" },
  { value: "twitter_post", label: "X post" },
  { value: "pinterest", label: "Pinterest pin" },
  { value: "blog", label: "Blog post" },
] as const;

export type CampaignType = (typeof CAMPAIGN_TYPES)[number]["value"];

export interface CampaignEntry {
  /** YYYY-MM-DD (India date). */
  date: string;
  type: string;
  /** HH:MM, India time. */
  time: string;
  topic: string;
}

export function isCampaignType(value: unknown): value is CampaignType {
  return CAMPAIGN_TYPES.some((t) => t.value === value);
}

/** The campaign stored in a job's content_plan, grouped by date. Empty when the job is not a campaign. */
export function campaignOf(plan: unknown): Record<string, CampaignEntry[]> {
  const raw = plan && typeof plan === "object" ? (plan as Record<string, unknown>)[CAMPAIGN_KEY] : null;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, CampaignEntry[]> = {};
  for (const [date, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    out[date] = list
      .filter((e): e is CampaignEntry => !!e && typeof e === "object" && typeof (e as CampaignEntry).type === "string")
      .map((e) => ({ date, type: e.type, time: String(e.time ?? "09:00").slice(0, 5), topic: String(e.topic ?? "") }));
  }
  return out;
}

export function groupByDate(entries: CampaignEntry[]): Record<string, CampaignEntry[]> {
  const out: Record<string, CampaignEntry[]> = {};
  for (const e of entries) (out[e.date] ??= []).push(e);
  for (const list of Object.values(out)) list.sort((a, b) => a.time.localeCompare(b.time));
  return out;
}

/** Prompt lines that tell the writer exactly which topic each card must cover. Empty for a normal job. */
export function campaignContext(campaign: Record<string, CampaignEntry[]>, dates: string[]): string {
  const lines: string[] = [];
  for (const date of dates) {
    for (const e of campaign[date] ?? []) {
      lines.push(`- ${date} ${e.time} ${e.type}: ${e.topic}`);
    }
  }
  if (!lines.length) return "";
  return `\n\nCAMPAIGN TOPICS (mandatory): each requested piece below has a fixed topic. Write that piece about exactly that topic, in the brand's voice, and use no other topic for it. Pieces of the same format on the same date follow the order listed.\n${lines.join("\n")}\n`;
}

type RowLike = { scheduled_date?: unknown; type?: unknown; style_meta?: unknown } & Record<string, unknown>;

/**
 * Gives each row the time of its campaign card (matched by date and format, in time order) and marks it
 * as a campaign card, so the publish job posts it at that exact time.
 */
export function applyCampaign<T extends RowLike>(rows: T[], campaign: Record<string, CampaignEntry[]>, autopost: boolean): T[] {
  const used = new Map<string, number>();
  return rows.map((row) => {
    const date = String(row.scheduled_date ?? "");
    const type = String(row.type ?? "");
    const list = (campaign[date] ?? []).filter((e) => e.type === type);
    const key = `${date}|${type}`;
    const index = used.get(key) ?? 0;
    used.set(key, index + 1);
    const entry = list[index];
    if (!entry) return row;
    const meta = row.style_meta && typeof row.style_meta === "object" ? (row.style_meta as Record<string, unknown>) : {};
    return {
      ...row,
      scheduled_time: entry.time,
      autopost,
      style_meta: { ...meta, campaign: true, campaign_topic: entry.topic.slice(0, 200) },
    };
  });
}

/** Per-date quota (count of each format) for the job's content_plan. */
export function campaignQuota(
  entries: CampaignEntry[],
  allTypes: readonly string[],
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const e of entries) {
    out[e.date] ??= Object.fromEntries(allTypes.map((t) => [t, 0]));
    out[e.date]![e.type] = (out[e.date]![e.type] ?? 0) + 1;
  }
  return out;
}

/** How long after its time a campaign card can still go out (covers a delayed or failed run). */
export const CAMPAIGN_WINDOW_MINUTES = 360;

/**
 * True when a campaign card is due: its own date and time (India time) have passed, but not so long ago
 * that posting it now would be a surprise. `now` is the India date and HH:MM[:SS] time.
 */
export function isCampaignDue(date: string, time: string | null, now: { today: string; time: string }): boolean {
  const at = Date.parse(`${date}T${(time ?? "09:00").slice(0, 5)}:00Z`);
  const current = Date.parse(`${now.today}T${now.time.slice(0, 5)}:00Z`);
  if (Number.isNaN(at) || Number.isNaN(current)) return false;
  const minutes = (current - at) / 60_000;
  return minutes >= 0 && minutes < CAMPAIGN_WINDOW_MINUTES;
}

/** Light check of a plan typed or pasted by the user. Returns the clean entries and the problems found. */
export function validateCampaign(entries: CampaignEntry[]): { entries: CampaignEntry[]; problems: string[] } {
  const problems: string[] = [];
  const clean: CampaignEntry[] = [];
  entries.forEach((e, i) => {
    const row = `Row ${i + 1}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return void problems.push(`${row}: pick a date.`);
    if (!isCampaignType(e.type)) return void problems.push(`${row}: pick a format.`);
    if (!/^\d{2}:\d{2}$/.test(e.time)) return void problems.push(`${row}: pick a time.`);
    if (e.topic.trim().length < 5) return void problems.push(`${row}: write the topic.`);
    clean.push({ ...e, topic: e.topic.trim().slice(0, 300) });
  });
  if (clean.length > 40) problems.push("A campaign can have at most 40 cards.");
  return { entries: clean.slice(0, 40), problems };
}

/**
 * PostgREST filter (for .or()) that keeps only routine cards. Campaign cards carry style_meta.campaign = true and
 * live in the separate "My Campaign Calendar"; the routine calendar and routine generation never see or touch them.
 */
export const NOT_CAMPAIGN = "style_meta->>campaign.is.null,style_meta->>campaign.neq.true";

/** True when a generation job's plan is a campaign's. */
export const isCampaignPlan = (plan: unknown): boolean => Object.keys(campaignOf(plan)).length > 0;
