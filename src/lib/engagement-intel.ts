/**
 * Engagement intelligence: what makes content engaging, gathered from published platform guidance and large
 * analyses, then handed to the Brand Brain. It decides HOW a piece is written (hook, structure, format, call to
 * action). It never decides WHAT is said: facts, offers, numbers and positioning come only from the Brand Profile.
 *
 * Researched 2 Dec 2026. Every item carries its evidence level so the Brain (and we) know what is firm and what is a
 * working assumption. LOVIZA's own results (tracked links, measured posts) overrule this list through the weekly
 * learning loop, so a wrong assumption here is corrected by data, not kept.
 */
export type Evidence = "analysis" | "reported" | "practice";

export interface Factor {
  rule: string;
  evidence: Evidence;
}

export const ENGAGEMENT_RESEARCH = {
  researchedOn: "2026-12-02",
  sources: [
    { name: "Buffer: how LinkedIn's algorithm works in 2026 (analysis of 1M+ and 2M+ posts; quotes from LinkedIn's team)", url: "https://buffer.com/library/linkedin-algorithm/" },
    { name: "Instagram Reels ranking factors: watch time, likes per reach, DM shares (reported, attributed to Instagram's head)", url: "https://dev.to/stklen/instagram-reels-algorithm-2026-the-3-official-ranking-factors-mme" },
    { name: "Reel hook formulas and 3-second hold benchmarks", url: "https://www.opus.pro/blog/instagram-reels-hook-formulas" },
  ],
} as const;

/** True of every platform. */
export const UNIVERSAL: Factor[] = [
  { rule: "The first line (first 3 seconds of a video) must state a specific payoff or tension for THIS audience. No warm-up such as \"Today I want to talk about\", \"Hello everyone\" or \"Are you looking for\".", evidence: "reported" },
  { rule: "Hook styles that work: a contrarian line (\"Everyone says X, but...\"), a mistake to avoid, a short numbered list (3 to 7 items), a pointed question, or a before/after. A time-based hook (\"in 7 days\") is allowed only when that timeframe is in the Brand Profile.", evidence: "reported" },
  { rule: "The hook must be paid off. A hook that promises more than the piece delivers loses trust and watch time.", evidence: "reported" },
  { rule: "One idea per piece. Concrete detail from the brand (a real product, step, place, customer problem in the audience's own words) beats a general claim.", evidence: "practice" },
  { rule: "Make it worth sharing or saving: a checklist, a myth corrected, a mistake avoided, a simple how-to. Content people send to a friend or keep for later is rewarded most on Instagram.", evidence: "reported" },
  { rule: "End with ONE clear next step (message on WhatsApp, visit the website). Never beg for likes, shares or comments: platforms penalise engagement bait.", evidence: "analysis" },
  { rule: "Human rhythm: short sentences, plain words, a mix of line lengths. Avoid stock phrases (\"in today's fast-paced world\", \"unlock the power\", \"game-changer\", \"effortlessly\", \"seamless\").", evidence: "practice" },
  { rule: "Never invent an event, live session, webinar, giveaway, deadline, discount, statistic, customer story or timeframe. If it is not in the Brand Profile it does not exist.", evidence: "practice" },
];

export const PLATFORM: Record<string, { label: string; factors: Factor[] }> = {
  instagram_reel: {
    label: "Instagram Reel",
    factors: [
      { rule: "Ranking is driven by watch time, likes per reach and shares sent by direct message. Write for people watching to the end and sending it to someone.", evidence: "reported" },
      { rule: "On-screen text and the spoken hook land in the first second. Aim for a 3-second hold of at least 60%.", evidence: "reported" },
      { rule: "15 to 30 seconds, original, with audio, no other app's watermark.", evidence: "reported" },
    ],
  },
  youtube_short: { label: "YouTube Short", factors: [{ rule: "Same craft as a Reel: instant hook, one idea, a loop-friendly ending, under 30 seconds.", evidence: "practice" }] },
  tiktok_video: { label: "TikTok", factors: [{ rule: "Same craft as a Reel: instant hook, one idea, native-feeling pace, under 30 seconds.", evidence: "practice" }] },
  product_service_video: { label: "Product or service video", factors: [{ rule: "Open on the customer's problem, show the product or service solving it, end on the next step. Keep it tight; show, do not list features.", evidence: "practice" }] },
  linkedin_post: {
    label: "LinkedIn post",
    factors: [
      { rule: "Value and expertise beat virality. Put the most interesting point in the first two lines, then the payoff, then the detail.", evidence: "analysis" },
      { rule: "Document / PDF carousels get the most engagement, then video, then images, then text-only; posts built around an outside link get less. A short list-style post with a clear takeaway is the closest text form.", evidence: "analysis" },
      { rule: "End with one thoughtful question that people with real experience can answer. Three or fewer hashtags. Never ask for likes or shares.", evidence: "analysis" },
    ],
  },
  instagram_post: {
    label: "Instagram post",
    factors: [
      { rule: "Saves and shares matter: make the post a small useful thing (a checklist, a myth, a how-to). The first line of the caption is the hook; the picture states the same promise.", evidence: "reported" },
    ],
  },
  carousel: { label: "Carousel", factors: [{ rule: "Slide 1 is the hook, slides 2 to 5 each give one point, the last slide is the next step. One idea across the whole carousel.", evidence: "practice" }] },
  facebook_post: { label: "Facebook post", factors: [{ rule: "Conversational and local. A direct question or a useful tip with the offer stated plainly; keep it short.", evidence: "practice" }] },
  twitter_post: { label: "X post", factors: [{ rule: "One sharp idea, a strong first six words, no filler, no hashtags beyond one. Leave room for the link.", evidence: "practice" }] },
  pinterest: { label: "Pinterest pin", factors: [{ rule: "Search-led: a clear descriptive title using the brand's keywords, and a pin that answers the search at a glance.", evidence: "practice" }] },
  blog: { label: "Blog post", factors: [{ rule: "Answer one real customer question in the title; open with the answer, then the detail; short paragraphs; the keyword in the title and the first paragraph.", evidence: "practice" }] },
};

const tag = (e: Evidence) => (e === "analysis" ? "(measured in large analyses)" : e === "reported" ? "(reported platform guidance)" : "(working assumption: our own results will confirm or replace it)");

/** The block added to the writer's prompt for the content types in this batch. */
export function engagementContext(types: readonly string[]): string {
  const lines: string[] = [];
  lines.push("\n\n=== WHAT MAKES CONTENT ENGAGING (researched; applies to HOW you write, never to WHAT you claim) ===");
  lines.push("The Brand Profile is the only source of facts, offers, numbers and positioning. These factors only shape the hook, structure and call to action.");
  for (const f of UNIVERSAL) lines.push(`- ${f.rule}`);
  for (const t of types) {
    const p = PLATFORM[t];
    if (!p) continue;
    lines.push(`${p.label}:`);
    for (const f of p.factors) lines.push(`  - ${f.rule} ${tag(f.evidence)}`);
  }
  return lines.join("\n") + "\n";
}

/** What the editor scores against (appended to the editor's scoring instructions). */
export const ENGAGEMENT_RUBRIC = `Also score engagement craft: the first line (or first 3 seconds) states a specific payoff with no warm-up; the hook is paid off; one idea only; it is worth saving or sending to someone; it ends with exactly one clear next step and no begging for likes or comments; no stock phrases. A piece that invents an event, live session, webinar, giveaway, deadline, discount, statistic or customer story scores at most 3.`;
