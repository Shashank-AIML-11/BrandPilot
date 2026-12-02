/**
 * Growth plan logic that needs no database or model (pure, testable): how a brand is assessed, how the funnel
 * mix follows from that assessment, and how each content slot gets a funnel stage and a topic.
 */
export type Stage = "reach" | "trust" | "consider" | "convert";
export const STAGES: Stage[] = ["reach", "trust", "consider", "convert"];

export const STAGE_INFO: Record<Stage, { label: string; job: string; cta: string }> = {
  reach: { label: "Reach new people", job: "Get strangers who fit the ideal customer to notice and remember the brand. Teach, surprise or solve a small problem. No hard sell.", cta: "No ask beyond following or watching on; at most a soft pointer." },
  trust: { label: "Build trust", job: "Show the brand knows its field: proof from the Brand Profile, how it works, honest answers, behind the scenes.", cta: "A soft pointer to learn more." },
  consider: { label: "Help them choose", job: "Answer the questions people ask before buying: who it is for, what is included, how it compares, common doubts.", cta: "Invite a question on WhatsApp." },
  convert: { label: "Win the customer", job: "Make the next step easy: the current offer or the main service, who it suits, exactly how to start.", cta: "ONE direct step: message on WhatsApp or visit the website." },
};

export type BrandStage = "new" | "emerging" | "established";

export interface AssessFacts {
  postedTotal: number;
  hasDocuments: boolean;
  hasWebsite: boolean;
  /** Brand Strength components, 0-100 each. */
  strength: { profile: number; consistency: number; reach: number; engagement: number; customers: number } | null;
  score: number | null;
}

export interface Assessment {
  stage: BrandStage;
  stageNote: string;
  weakSpots: string[];
  focus: string[];
  mix: Record<Stage, number>;
  score: number | null;
  /** India date the assessment was last recomputed (daily). */
  assessedOn?: string;
}

const BASE_MIX: Record<BrandStage, Record<Stage, number>> = {
  new: { reach: 40, trust: 30, consider: 20, convert: 10 },
  emerging: { reach: 25, trust: 30, consider: 25, convert: 20 },
  established: { reach: 15, trust: 25, consider: 30, convert: 30 },
};

export function assessmentFrom(f: AssessFacts): Assessment {
  const stage: BrandStage = f.postedTotal === 0 && !f.hasDocuments && !f.hasWebsite ? "new" : f.postedTotal < 20 ? "emerging" : "established";
  const stageNote =
    stage === "new"
      ? "A brand new brand with no marketing history: build recognition and trust first, with a light enquiry path."
      : stage === "emerging"
        ? "A brand with some presence or material but little measured history: learn fast what draws customers while building trust."
        : "A brand with a posting history: lean on what the results show and push enquiries.";
  const mix = { ...BASE_MIX[stage] };
  const weakSpots: string[] = [];
  const focus: string[] = [];
  const s = f.strength;
  const move = (from: Stage, to: Stage, n: number) => {
    const t = Math.min(n, mix[from] - 5);
    if (t > 0) {
      mix[from] -= t;
      mix[to] += t;
    }
  };
  if (s) {
    if (s.consistency < 40) { weakSpots.push("posting consistency"); focus.push("keep every day filled; simple, repeatable post formats"); }
    if (s.reach < 25 && stage !== "new") { weakSpots.push("reach"); focus.push("more hooks aimed at new audiences (shareable how-tos, myths, mistakes)"); move("convert", "reach", 10); }
    if (s.engagement < 30 && s.reach >= 25) { weakSpots.push("engagement"); focus.push("stronger first lines and one idea per post"); move("consider", "trust", 10); }
    if (s.customers < 30 && s.reach >= 40) { weakSpots.push("customers reached"); focus.push("people are seeing the brand but not acting: clearer offer and one direct next step"); move("reach", "convert", 15); }
    if (s.profile < 70) { weakSpots.push("an incomplete Brand Profile"); focus.push("stay strictly inside the facts that are in the profile"); }
  }
  return { stage, stageNote, weakSpots, focus, mix, score: f.score };
}

/** Which stage each slot gets: closest to the mix across the batch, nudged by what each format does best. */
const TYPE_BIAS: Record<string, Partial<Record<Stage, number>>> = {
  instagram_reel: { reach: 1.5 }, youtube_short: { reach: 1.5 }, tiktok_video: { reach: 1.5 },
  product_service_video: { consider: 1.4, convert: 1.4 },
  linkedin_post: { trust: 1.4, consider: 1.3 }, blog: { trust: 1.3, consider: 1.4 }, carousel: { trust: 1.3, consider: 1.3 },
  facebook_post: { convert: 1.3 }, pinterest: { reach: 1.3 },
};

export interface SlotRef { date: string; type: string; index: number }
export interface WeekTopic { stage: Stage; topic: string }

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

export function assignStages(slots: SlotRef[], mix: Record<Stage, number>): Map<string, Stage> {
  const out = new Map<string, Stage>();
  const counts: Record<Stage, number> = { reach: 0, trust: 0, consider: 0, convert: 0 };
  const total = STAGES.reduce((a, k) => a + mix[k], 0) || 1;
  slots.forEach((slot, i) => {
    let best: Stage = "reach";
    let bestScore = -Infinity;
    for (const st of STAGES) {
      const want = (mix[st] / total) * (i + 1);
      const bias = TYPE_BIAS[slot.type]?.[st] ?? 1;
      const score = (want - counts[st]) * bias + hash(`${slot.date}|${slot.type}|${slot.index}|${st}`) * 0.2;
      if (score > bestScore) { bestScore = score; best = st; }
    }
    counts[best] += 1;
    out.set(`${slot.date}|${slot.type}|${slot.index}`, best);
  });
  return out;
}

/** Gives each slot a topic from the week's list, preferring one of the slot's own stage. */
export function assignTopics(slots: SlotRef[], stages: Map<string, Stage>, topics: WeekTopic[]): Array<{ slot: SlotRef; stage: Stage; topic: string | null }> {
  const used = new Set<number>();
  return slots.map((slot) => {
    const stage = stages.get(`${slot.date}|${slot.type}|${slot.index}`) ?? "reach";
    let pick = topics.findIndex((t, i) => !used.has(i) && t.stage === stage);
    if (pick < 0) pick = topics.findIndex((t, i) => !used.has(i));
    if (pick >= 0) used.add(pick);
    return { slot, stage, topic: pick >= 0 ? topics[pick]!.topic : null };
  });
}

export function weekIndexFor(builtOn: string, date: string, weeks: number): number {
  const days = Math.floor((Date.parse(date) - Date.parse(builtOn)) / 86_400_000);
  if (!Number.isFinite(days) || weeks <= 0) return 0;
  return Math.min(weeks - 1, Math.max(0, Math.floor(days / 7)));
}
