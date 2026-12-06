/**
 * Art director: looks at a finished poster the way a person would and decides whether it ships.
 * Pure decision logic (no network) so it can be tested; the vision call is passed in.
 */
export type PosterReview = {
  /** 1-10: can every line of text be read at phone size, and does it look designed? */
  score: number;
  /** Text the viewer cannot read comfortably (low contrast, busy photo behind it, clipped, overlapping). */
  unreadable: boolean;
  /** Short plain reasons, shown in the item's design note. */
  issues: string[];
};

export const SAFE_TEMPLATES = ["color_block", "split_photo", "polaroid", "circle_ring"] as const;

export const ART_DIRECTOR_SYSTEM =
  "You are a strict art director for Instagram posters made for small businesses. You see ONE finished poster. " +
  "Judge it like a viewer scrolling a phone feed. Answer JSON only: " +
  '{"score":1-10,"unreadable":true|false,"issues":["short reason", ...]}. ' +
  "Mark unreadable=true if ANY text (headline, supporting line, button, logo) is hard to read because its colour is close to " +
  "what sits behind it (white text on a bright TV or wall, dark text on a dark object, text over a busy part of the photo), " +
  "is cut off, overlaps another element, or is too small to read on a phone. Score 8-10 only when all text is clearly readable " +
  "and the layout looks deliberate. Maximum 3 issues, each under 12 words.";

export function normaliseReview(raw: unknown): PosterReview {
  const r = (raw ?? {}) as { score?: unknown; unreadable?: unknown; issues?: unknown };
  const n = Number(r.score);
  const score = Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n))) : 5;
  const issues = Array.isArray(r.issues) ? r.issues.map((x) => String(x).slice(0, 90)).filter(Boolean).slice(0, 3) : [];
  return { score, unreadable: r.unreadable === true || score <= 5, issues };
}

export function passes(r: PosterReview): boolean {
  return !r.unreadable && r.score >= 7;
}

/** Next template to try: one the brand has not just failed with, chosen by seed so it varies between posts. */
export function saferTemplate(current: string | null | undefined, seed: string, tried: string[] = []): string {
  const pool = SAFE_TEMPLATES.filter((t) => t !== current && !tried.includes(t));
  const list = pool.length ? pool : [...SAFE_TEMPLATES];
  const sum = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 11);
  return list[sum % list.length]!;
}

export type DirectedResult = { png: Uint8Array; template: string | null; review: PosterReview | null; rounds: number; note: string };

/**
 * Renders, reviews, and re-renders with a safer template when the review fails (at most `maxRounds` extra tries).
 * Keeps the best-scoring render. Never throws because of the reviewer: a failed review ships the first render.
 */
export async function directPoster(args: {
  template: string | null;
  seed: string;
  render: (template: string | null) => Promise<Uint8Array>;
  review: (png: Uint8Array) => Promise<PosterReview>;
  maxRounds?: number;
}): Promise<DirectedResult> {
  const max = args.maxRounds ?? 2;
  let template = args.template;
  const tried: string[] = template ? [template] : [];
  let best: DirectedResult | null = null;
  for (let round = 0; round <= max; round++) {
    const png = await args.render(template);
    let review: PosterReview | null = null;
    try {
      review = await args.review(png);
    } catch (e) {
      const note = `art director unavailable (${e instanceof Error ? e.message : String(e)})`.slice(0, 160);
      return best ?? { png, template, review: null, rounds: round, note };
    }
    const cur: DirectedResult = { png, template, review, rounds: round, note: "" };
    if (!best || review.score > (best.review?.score ?? 0)) best = cur;
    if (passes(review)) {
      best.note = round === 0 ? `art director approved (${review.score}/10)` : `art director fixed it in ${round} redo (${review.score}/10)`;
      return best;
    }
    template = saferTemplate(template, args.seed, tried);
    tried.push(template);
  }
  const b = best!;
  b.note = `art director: best of ${max + 1} tries (${b.review?.score ?? "?"}/10): ${(b.review?.issues ?? []).join("; ")}`.slice(0, 200);
  return b;
}
