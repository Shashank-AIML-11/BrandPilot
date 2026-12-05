/**
 * Content quality gate. Server-only.
 *
 * Runs on the freshly written pieces before they are saved:
 *  1. Plain checks (no AI): common AI-sounding phrases, em-dash overuse, a piece that
 *     resembles something posted recently or earlier in the same batch.
 *  2. One editor pass (a single AI call for the whole batch) that scores every piece and
 *     rewrites the weak ones: sharper hook, more specific, more human, same facts.
 *
 * A rewrite is never allowed to bring in a number that is not already in the brand's own
 * information or in the original text. Everything fails soft: if the editor call fails or is
 * slow, the original pieces are saved unchanged (apart from the plain clean-ups).
 *   CONTENT_QUALITY_GATE        "off" switches the editor pass off (default on)
 *   CONTENT_QUALITY_MIN_SCORE   rewrite below this score out of 10 (default 7)
 *   CONTENT_QUALITY_TIMEOUT_MS  longest the editor pass may take (default 25000)
 */
import { ENGAGEMENT_RUBRIC } from "@/lib/engagement-intel";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chatJSON } from "@/lib/ai.server";
import { occasionLine } from "@/lib/occasions";

type AdminClient = SupabaseClient<Database>;
type Row = Record<string, unknown>;

/** Phrases that make a post read as machine-written. Matched case-insensitively. */
export const AI_CLICHES = [
  "in today's fast-paced world",
  "in today's digital age",
  "in the ever-evolving",
  "ever-evolving",
  "fast-paced world",
  "game-changer",
  "game changer",
  "unlock the power",
  "unlock your",
  "unlock the secret",
  "elevate your",
  "take your .{0,30} to the next level",
  "to the next level",
  "revolutionize",
  "revolutionise",
  "delve into",
  "dive into",
  "dive deep",
  "seamless",
  "cutting-edge",
  "state-of-the-art",
  "unleash",
  "supercharge",
  "look no further",
  "rich tapestry",
  "navigate the",
  "stay tuned",
  "whether you're a",
  "in the world of",
  "embark on",
  "testament to",
  "harness the power",
  "it's no secret that",
  "are you ready to",
  "say goodbye to",
  // Stock headline openers that make every post read the same (flagged so the editor rewrites them).
  "boost your",
  "transform your",
  "streamline your",
  "elevate your",
  "supercharge",
  "unlock the",
  "revolutioni[sz]e",
  "effortless(?:ly)?",
  "seamless(?:ly)?",
  "discover (?:the )?(?:automated|power)",
  "to the next level",
  "game[- ]chang(?:er|ing)",
];

const CLICHE_RES = AI_CLICHES.map((p) => new RegExp(p, "i"));

export function clichesIn(text: string): string[] {
  return CLICHE_RES.filter((re) => re.test(text)).map((re) => (text.match(re)?.[0] ?? "").toLowerCase());
}

/** " — " used as a dash is a strong sign of machine writing; use a comma instead. */
export function plainDashes(text: string): string {
  return text.replace(/\s+[—–]\s+/g, ", ").replace(/([a-z0-9])—([a-z0-9])/gi, "$1, $2");
}

const STOP = new Set("a an the and or of to in on for with is are was were be it this that your you we our at as by from not but so if can will just".split(" "));

export function wordSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9ऀ-࿿\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/** 0 = nothing in common, 1 = same words. */
export function similarity(a: string, b: string): number {
  const x = wordSet(a);
  const y = wordSet(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / (x.size + y.size - shared);
}

export const SIMILAR_AT = 0.45;

/** Every number in `text` already appears in `allowed` (commas and spaces ignored). */
export function numbersAllowed(text: string, allowed: string): boolean {
  // whole numbers only: "7" is not allowed just because "2027" or "70" appears somewhere in the brand text
  const norm = (s: string) => s.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const facts = new Set(norm(allowed).match(/\d+(?:\.\d+)?/g) ?? []);
  return (norm(text).match(/\d+(?:\.\d+)?/g) ?? []).every((n) => facts.has(n));
}

/** "3 ways", "5 quick tips" count the items of the piece itself, they are not facts about the brand. */
export function withoutListCounts(t: string): string {
  return t.replace(/\b(?:[2-9]|10)\s+(?:(?:quick|simple|easy|key|common|real|big|small|smart|best)\s+)?(?:ways?|tips?|steps?|things?|mistakes?|reasons?|questions?|checks?|myths?|signs?|benefits?|rules?|ideas?|secrets?|habits?|hacks?|facts?|points?|types?)\b/gi, "");
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
const fingerprint = (r: Row) => `${text(r["title"])} ${text(r["caption"]).slice(0, 160)}`;

export interface RuleFinding {
  index: number;
  cliches: string[];
  similarTo: string;
  /** Claims the brand information does not support (invented numbers, customer stories, off-season festivals). */
  claims: string[];
}

const STORY = /\b([Mm]eet [A-Z][a-z]+|[A-Z][a-z]+['’]s (?:story|journey|win|result)|went from \d|real stories?|success stor(?:y|ies)|a customer (?:said|told)|one of our (?:customers|clients|students|patients|parents))\b/;
const EVENT_RE = /\b(?:join us live|live (?:demo|session|webinar|q ?& ?a|stream|workshop)|webinar|giveaway|contest|today only|ends (?:tonight|today|soon)|hurry|last chance|register now|free (?:consultation|trial|demo|audit))\b/i;
const PLACEHOLDER_RE = /\[(?!(?:HOOK|BODY|CTA)\])[A-Za-z][^\]\n]{0,30}\]/i;
const RISK_RE = /\b(guarantee[ds]?|risk[- ]free|faster than ever|in (?:just )?(?:a few |\d+ )?seconds|in just (?:an? |one |\d+ )(?:hour|minute)s?|in half|half the (?:time|cost)|twice as fast|\d+x faster|100% (?:safe|natural|effective|secure)|(?:magic(?:al)?|miracle|game[- ]chang(?:er|ing)|revolutionary|unbelievable)|(?:save[sd]?|saving) (?:you )?(?:hours|an hour|one hour|\d+ hours)|(?:an|one|1)[- ]hour (?:tip|fix|trick|win))\b/i;
// Health and speed promises are never allowed on the brand's say-so: a compliance note that says
// "never promise pain-free" mentions the word too, so the brand text cannot clear them.
const HARD_RISK_RE = /\b(pain[- ]?free|painless|no pain|zero pain|cures?|instant(?:ly)?|same[- ]day (?:cash|payment|results?)|overnight results?)/i;
// An offer the brand never made ("free trial", "free demo") is an invented offer unless its own text mentions it.
const INVENTED_OFFER_RE = /\bfree (?:trial|demo|sample|shipping|delivery|gift|audit|session|class|consultation|x-?ray|quote)\b|\b\d+[- ]?(?:hour|hr|day)s? (?:free )?trial\b|\bmoney[- ]back\b/i;
const FESTIVAL_RE = /diwali|dhanteras|holi\b|christmas|new year|raksha bandhan|rakhi|eid\b|navratri|dussehra|ganesh chaturthi|valentine|black friday|pongal|sankranti|onam|janmashtami|karwa chauth/i;


const UNIT_SYNONYMS: Array<[RegExp, string]> = [
  [/^(?:%|percent|per cent)$/i, "%|percent|per cent"],
  [/^(?:kg|kilos?)$/i, "kg|kilos?|kilograms?"],
  [/^(?:grams?)$/i, "grams?|g"],
  [/^(?:ml)$/i, "ml|millilit(?:re|er)s?"],
  [/^(?:litres?|liters?)$/i, "litres?|liters?|l"],
  [/^(?:minutes?|mins?)$/i, "minutes?|mins?"],
  [/^(?:hours?|hrs?)$/i, "hours?|hrs?"],
  [/^days?$/i, "days?"],
  [/^weeks?$/i, "weeks?"],
  [/^months?$/i, "months?"],
  [/^years?$/i, "years?"],
];
const CURRENCY_RE = /(?:₹|\brs\.?\s?|\binr\s?)\s?(\d[\d,]*(?:\.\d+)?)/gi;
const UNIT_NUM_RE = /(\d+(?:\.\d+)?)\s?[-‑–]?\s?(%|percent|per cent|kg|kilos?|grams?|ml|litres?|liters?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)(?![A-Za-z])/gi;

/** Money, percentages and measurements must appear in the brand information WITH their unit; a bare "3" elsewhere is not enough. */
export function unitClaims(t: string, allowed: string): string[] {
  const a = allowed.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const bad: string[] = [];
  for (const m of t.matchAll(CURRENCY_RE)) {
    const n = (m[1] ?? "").replace(/,/g, "");
    if (!new RegExp(`(?:₹|\\brs\\.?\\s?|\\binr\\s?)\\s?${n}\\b|\\b${n}\\s?(?:rupees|rs\\b|inr\\b)`, "i").test(a)) bad.push(m[0].trim());
  }
  for (const m of t.matchAll(UNIT_NUM_RE)) {
    const n = m[1] ?? "";
    const unit = m[2] ?? "";
    const alt = UNIT_SYNONYMS.find(([re]) => re.test(unit))?.[1];
    if (!alt) continue;
    const pre = unit === "%" || /percent|per cent/i.test(unit) ? "" : "\\b";
    if (!new RegExp(`${pre}${n.replace(".", "\\.")}\\s?[-‑–]?\\s?(?:${alt})(?![A-Za-z])`, "i").test(a)) bad.push(m[0].trim());
  }
  return [...new Set(bad)];
}

const NON_ENGLISH_RE = /\b(ghar|hai|hain|kya|kaise|aap|apna|apni|nahi|mein|karo|karein|sabse|bahut|paisa|dukaan|jaldi|accha|achha)\b|[\u0900-\u097F]/i;

function brandLine(brandText: string, label: RegExp): string {
  return label.exec(brandText)?.[1]?.trim() ?? "";
}
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9%₹]+/g, " ").replace(/\s+/g, " ").trim();


// ---- Words and names the brand does not allow (hard check, plain code) -------------------------------
const NEGATION_CUE = /\b(never|don'?t|do not|dont|avoid|banned?|forbidden|must not|mustn'?t|not (?:use|say|mention|write)|no use of|stop using)\b/i;
const POSITIVE_CUE = /\b(always|must (?:appear|include|say|use|mention)|should (?:appear|include))\b/i;
const LIST_CUE = /(?:banned|forbidden|avoid(?:ed)?|never use|do not use|don'?t use)(?: the)?(?: words?| terms?| phrases?| names?)?\s*[:\-]\s*([^\n.]+)/gi;

function cleanTerm(raw: string): string {
  return raw.replace(/\(.*?\)/g, "").replace(/^[\s"'“”‘’.,;:\-]+|[\s"'“”‘’.,;:\-]+$/g, "").trim();
}

/**
 * Words the brand has said must not appear: quoted words in a "never / don't / avoid" sentence of the
 * voice do's and don'ts or compliance notes, a "banned words: a, b" list, and competitor names.
 */
export function bannedTerms(brandText: string): string[] {
  const terms = new Set<string>();
  const add = (raw: string) => {
    const t = cleanTerm(raw);
    if (t.length >= 3 && t.length <= 40 && t.split(/\s+/).length <= 4) terms.add(t.toLowerCase());
  };
  const rules = [
    brandLine(brandText, /Voice do's and don'ts[^\n:]*:\s*([^\n]+)/i),
    brandLine(brandText, /Compliance notes[^\n:]*:\s*([^\n]+)/i),
  ].join("\n");
  for (const sentence of rules.split(/(?<=[.!?])\s+|\n|;/)) {
    if (!NEGATION_CUE.test(sentence) || POSITIVE_CUE.test(sentence)) continue;
    for (const m of sentence.matchAll(/["“”]([^"“”\n]{2,40})["“”]/g)) add(m[1] ?? "");
  }
  for (const m of rules.matchAll(LIST_CUE)) for (const part of (m[1] ?? "").split(/,|\bor\b|\band\b|\//)) add(part);
  for (const part of brandLine(brandText, /Competitors[^\n:]*:\s*([^\n]+)/i).split(/[,;]/)) add(part);
  // the brand's own name is never banned
  const own = brandLine(brandText, /Business name:\s*([^\n]+)/i).toLowerCase();
  if (own) for (const t of [...terms]) if (own.includes(t) || t.includes(own)) terms.delete(t);
  return [...terms];
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Which of the banned terms a text uses (whole words, any case). */
export function bannedHits(t: string, terms: string[]): string[] {
  return terms.filter((term) => new RegExp(`(?<![A-Za-z0-9])${escapeRe(term)}(?![A-Za-z0-9])`, "i").test(t));
}

/** What a piece says that the brand information does not back up. Empty when the piece is clean. */
export function unsupportedClaims(r: Row, brandText: string): string[] {
  const t = `${text(r["title"])} ${text(r["caption"])} ${text(r["video_script"])} ${text(r["body"]).slice(0, 1500)} ${text(r["image_prompt"]).replace(/\|\|?/g, " ")}`;
  const date = text(r["scheduled_date"]);
  const near = date ? occasionLine(date) : "";
  const allowed = `${brandText} ${near} ${date}`;
  const out: string[] = [];
  const nums = [...new Set((withoutListCounts(t).match(/\d+(?:\.\d+)?/g) ?? []).filter((n) => !numbersAllowed(n, allowed)))];
  if (nums.length) out.push(`numbers that are not in the brand information (${nums.join(", ")})`);
  if (!/real customer testimonials supplied/i.test(brandText) && STORY.test(t)) out.push("an invented customer story or result (the brand supplied no testimonials)");
  const units = unitClaims(t, allowed);
  if (units.length) out.push(`amounts or measurements that are not in the brand information (${units.join(", ")})`);
  const nonEnglish = t.match(NON_ENGLISH_RE)?.[0];
  if (nonEnglish) out.push(`a non-English word (${nonEnglish}); write English only`);
  // An offer must be quoted exactly. A piece that clearly talks about an offer but words it differently is flagged.
  const offers = brandLine(brandText, /Current offers[^\n:]*:\s*([^\n]+)/i).split(/[;]|\.\s/).map((x) => x.trim()).filter((x) => x.length > 8);
  const flat = squash(t);
  for (const offer of offers) {
    const words = squash(offer).split(" ").filter((w) => w && !STOP.has(w));
    const hit = words.filter((w) => flat.includes(w)).length;
    if (words.length >= 3 && hit / words.length >= 0.5 && !flat.includes(squash(offer))) {
      // Natural wording is fine; the offer's facts are not: every number in it must still appear.
      const missing = (offer.match(/\d+(?:[.,]\d+)?/g) ?? []).filter((n) => !flat.includes(squash(n)));
      if (missing.length) {
        out.push(`the offer's figures are changed or missing (${missing.join(", ")}); keep every number of: "${offer}"`);
        break;
      }
    }
  }
  // An event, live session, giveaway or deadline the brand never announced is invented.
  const eventHit = t.match(EVENT_RE)?.[0];
  if (eventHit && !brandText.toLowerCase().includes(eventHit.toLowerCase())) out.push(`an event, live session, giveaway or deadline the brand never announced ("${eventHit}")`);
  // At least one focus keyword (all its words) must be in the piece.
  const kws = brandLine(brandText, /Focus keywords[^\n:]*:\s*([^\n]+)/i).split(",").map((x) => x.trim()).filter(Boolean);
  if (kws.length && !kws.some((k) => flat.includes(squash(k)))) {
    out.push(`none of the focus keywords is used; include one exactly: ${kws.slice(0, 3).join(" / ")}`);
  }
  const banned = bannedHits(t, bannedTerms(brandText));
  if (banned.length) out.push(`a word or name the brand does not allow (${banned.join(", ")})`);
  const ph = t.match(PLACEHOLDER_RE)?.[0];
  if (ph) out.push(`a leftover placeholder (${ph})`);
  const risk = t.match(RISK_RE)?.[1];
  if (risk && !brandText.toLowerCase().includes(risk.toLowerCase())) out.push(`a promise the brand never made (${risk})`);
  const hard = t.match(HARD_RISK_RE)?.[1];
  // The brand's own value propositions, products and keywords may use its words; compliance notes that forbid them do not count.
  const ownWords = `${brandLine(brandText, /Value propositions[^\n:]*:\s*([^\n]+)/i)} ${brandLine(brandText, /Products & services[^\n:]*:\s*([^\n]+)/i)} ${brandLine(brandText, /Focus keywords[^\n:]*:\s*([^\n]+)/i)}`.toLowerCase();
  if (hard && !ownWords.includes(hard.toLowerCase())) out.push(`a promise the brand cannot make (${hard})`);
  const offerWord = t.match(INVENTED_OFFER_RE)?.[0];
  if (offerWord && !brandText.toLowerCase().includes(offerWord.toLowerCase())) out.push(`an offer the brand never made (${offerWord})`);
  const fest = t.match(FESTIVAL_RE)?.[0];
  if (fest && date && !near.toLowerCase().includes(fest.toLowerCase().split(/\s+/)[0]!)) out.push(`mentions "${fest}" but no such occasion is near ${date}`);
  return out;
}

/** Plain checks over the batch and the recently posted pieces. */
/** Category labels a brand is flagged for when its own profile never uses them. */
const DRIFT_TERMS = ["content generation", "content generator", "content creation tool", "content engine", "content tool", "marketing automation", "automated marketing", "automate your content", "automating content", "scheduling tool", "social media manager", "ai writer", "post scheduler"];

/** Drift terms found in the text although the BRAND PROFILE block never says them. */
export function positioningDrift(text: string, brandText?: string): string[] {
  if (!brandText) return [];
  const m = /=== BRAND PROFILE[\s\S]*?=== END BRAND PROFILE ===/.exec(brandText);
  const profile = (m ? m[0] : brandText).toLowerCase();
  const low = text.toLowerCase();
  return DRIFT_TERMS.filter((t) => low.includes(t) && !profile.includes(t));
}

export function ruleFindings(rows: Row[], recent: string[], brandText?: string): RuleFinding[] {
  const out: RuleFinding[] = [];
  rows.forEach((r, index) => {
    const all = `${text(r["title"])} ${text(r["caption"])} ${text(r["video_script"])} ${text(r["image_prompt"])} ${text(r["body"]).slice(0, 1500)}`;
    const cliches = [...new Set([...clichesIn(all), ...positioningDrift(all, brandText).map((t) => `"${t}" (not how this brand describes itself; use the profile wording)`)])];
    let similarTo = "";
    const mine = fingerprint(r);
    const pool = [...recent, ...rows.slice(0, index).map(fingerprint)];
    for (const other of pool) {
      if (similarity(mine, other) >= SIMILAR_AT) {
        similarTo = other.slice(0, 80);
        break;
      }
    }
    const claims = brandText ? unsupportedClaims(r, brandText) : [];
    if (cliches.length || similarTo || claims.length) out.push({ index, cliches, similarTo, claims });
  });
  return out;
}

interface EditorItem {
  id: number;
  score: number;
  issues: string;
  title: string;
  caption: string;
  script: string;
}

const EDITOR_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          score: { type: "integer" },
          issues: { type: "string" },
          title: { type: "string" },
          caption: { type: "string" },
          script: { type: "string" },
        },
        required: ["id", "score", "issues", "title", "caption", "script"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const EDITOR_SYSTEM = `You are a sharp, experienced social media editor for small businesses in India. You edit posts written by an AI so they read like a skilled human wrote them for THIS brand.

Score each piece from 1 to 10 on: sounds like this brand (voice, dos and don'ts, compliance notes), a first line that stops the scroll, specific rather than generic (real products, places, details from the brand info), natural human rhythm (no stiff or salesy phrasing), and fit for the platform. Be strict: 7 means "I would post this as it is". ${ENGAGEMENT_RUBRIC}

For every piece scoring below the pass mark, rewrite its title, caption and (video only) script to fix the issues you found. Rules for rewrites:
- Keep the same idea and the same single language as the original. Never add words from another language.
- Use only facts, offers and numbers that appear in the brand information or in the original piece. Never invent statistics, prices, awards, customers or quotes.
- Say nothing about the business itself (what it sells, how it works, what it promises, results, history) unless the brand information says it. General helpful advice is fine; claims about THIS business are not.
- Obey the brand's compliance notes and do's and don'ts exactly.
- Open with a strong, specific first line. No filler openers, no phrases like "in today's fast-paced world", "unlock", "elevate", "game-changer".
- Vary sentence length. Use plain words. At most one emoji per few lines, and only if the brand uses them.
- Keep hashtags out of the caption body. Never add [HOOK]/[BODY]/[CTA] markers or the word CTA. Keep a video script's length.
- Do not use long dashes (— or –) as punctuation.
For pieces scoring at or above the pass mark, return empty strings for title, caption and script. Pieces you cannot improve: also empty strings.
"issues" is one short sentence naming the main problem, or "ok".`;

/** Mechanical clean-up that never needs the AI: platform length, finished sentences, poster typos. */
/** "#cafe to work from #brunch" becomes "#CafeToWorkFrom #brunch": a hashtag never contains spaces. */
export function fixHashtags(line: string): string {
  const out: string[] = [];
  for (const tok of line.trim().split(/\s+/).filter(Boolean)) {
    if (tok.startsWith("#")) out.push(tok.replace(/[^#\p{L}\p{N}_]/gu, ""));
    else if (out.length && out[out.length - 1]!.startsWith("#")) {
      const word = tok.replace(/[^\p{L}\p{N}_]/gu, "");
      if (word) out[out.length - 1] += word.charAt(0).toUpperCase() + word.slice(1);
    } else out.push(tok);
  }
  return out.join(" ");
}

export function finalizeRows(rows: Row[], brandText: string): void {
  const known = new Set((brandText.match(/[A-Za-z]{2,}/g) ?? []).map((w) => w.toLowerCase()));
  for (const r of rows) {
    const type = text(r["type"]);
    // hashtags never contain spaces (the field, and a trailing hashtag line in the caption)
    if (text(r["hashtags"]).includes("#")) r["hashtags"] = fixHashtags(text(r["hashtags"]));
    // a title is one line: a second line (often the focus keyword) is joined or dropped
    const titleLines = text(r["title"]).split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (titleLines.length > 1) {
      const [first = "", ...more] = titleLines;
      const rest = more.filter((l) => !first.toLowerCase().includes(l.toLowerCase()));
      r["title"] = rest.length ? `${first}: ${rest.join(" ")}` : first;
    }
    const capLines = text(r["caption"]).split("\n");
    const lastLine = capLines[capLines.length - 1] ?? "";
    if (capLines.length > 1 || /^\s*#/.test(lastLine)) {
      if (/^\s*#/.test(lastLine)) { capLines[capLines.length - 1] = fixHashtags(lastLine); r["caption"] = capLines.join("\n"); }
    }
    // X posts are at most 280 characters: cut at the last full sentence or word that fits
    const tagLen = type === "twitter_post" ? text(r["hashtags"]).length + 1 : 0;
    const xLimit = 270 - tagLen;
    if (type === "twitter_post" && text(r["caption"]).length > xLimit) {
      const cap = text(r["caption"]).slice(0, xLimit);
      const sentenceEnd = Math.max(cap.lastIndexOf(". "), cap.lastIndexOf("! "), cap.lastIndexOf("? "));
      r["caption"] = sentenceEnd > 80 ? cap.slice(0, sentenceEnd + 1).trim() : cap.replace(/\s+\S*$/, "").replace(/[,;:\-]$/, "") + ".";
    }
    // a video script must end on a finished sentence
    const script = text(r["video_script"]);
    if (script && !/[.!?।"')\]]\s*$/.test(script.trim())) {
      const cut = Math.max(script.lastIndexOf("."), script.lastIndexOf("!"), script.lastIndexOf("?"), script.lastIndexOf("।"));
      if (cut > script.length * 0.5) r["video_script"] = script.slice(0, cut + 1).trim();
    }
    // a poster headline with a made-up acronym or word (for example "GPS" for "GST") falls back to the title
    if (/post|pinterest/.test(type) && text(r["image_prompt"]).includes("|")) {
      const parts = text(r["image_prompt"]).split(/\|\|?/).map((x) => x.trim());
      const own = new Set(`${text(r["title"])} ${text(r["caption"])}`.toLowerCase().match(/[a-z]{2,}/g) ?? []);
      const unknown = (parts[0] ?? "").match(/\b[A-Z]{2,5}\b/g)?.some((w) => !known.has(w.toLowerCase()) && !own.has(w.toLowerCase()));
      if (unknown && text(r["title"]).trim()) { parts[0] = text(r["title"]).trim(); r["image_prompt"] = parts.join(" || "); }
    }
  }
}

export interface QualityOutcome {
  rows: Row[];
  /** What happened, for the log: how many were scored, rewritten, and the average score. */
  note: string;
}

function minScore(): number {
  const n = Number(process.env["CONTENT_QUALITY_MIN_SCORE"] ?? 7);
  return Number.isFinite(n) ? Math.min(10, Math.max(1, Math.round(n))) : 7;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`quality pass timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Recent titles and openings for this brand, newest first. */
async function recentFingerprints(admin: AdminClient, userId: string, brandId: string): Promise<string[]> {
  const { data } = await admin
    .from("content_items")
    .select("title, caption")
    .eq("user_id", userId)
    .eq("brand_id", brandId)
    .neq("status", "draft")
    .neq("status", "failed")
    .order("scheduled_date", { ascending: false })
    .limit(60);
  return ((data ?? []) as Array<{ title: string | null; caption: string | null }>).map(
    (r) => `${r.title ?? ""} ${(r.caption ?? "").slice(0, 160)}`,
  );
}

/**
 * Cleans and edits the batch. `brandText` is the brand's own information and playbook (the same
 * text the writer saw); it is also the only place rewritten numbers may come from.
 */
export async function polishRows(
  admin: AdminClient,
  opts: { userId: string; brandId: string; rows: Row[]; brandText: string },
): Promise<QualityOutcome> {
  const rows = opts.rows.map((r) => ({ ...r }));
  // Plain clean-up that never needs the AI.
  for (const r of rows) {
    for (const k of ["title", "caption", "video_script"] as const) if (typeof r[k] === "string") r[k] = plainDashes(r[k] as string);
  }
  if ((process.env["CONTENT_QUALITY_GATE"] ?? "on").trim().toLowerCase() === "off") {
    finalizeRows(rows, opts.brandText);
    return { rows, note: "editor pass off" };
  }
  try {
    const recent = await recentFingerprints(admin, opts.userId, opts.brandId).catch(() => []);
    const findings = ruleFindings(rows, recent, opts.brandText);
    const found = new Map(findings.map((f) => [f.index, f]));
    const pass = minScore();

    const list = rows
      .map((r, i) => {
        const meta = (r["style_meta"] ?? {}) as { pillar?: string; hook?: string; angle?: string };
        const f = found.get(i);
        const flags = [
          f?.cliches.length ? `uses stock phrases: ${f.cliches.join(", ")}` : "",
          f?.similarTo ? `too close to an earlier post: "${f.similarTo}"` : "",
          f?.claims.length ? `remove these unsupported claims: ${f.claims.join("; ")}` : "",
        ].filter(Boolean);
        return [
          `#${i} ${text(r["type"])} on ${text(r["scheduled_date"])}${meta.pillar ? ` | pillar: ${meta.pillar}` : ""}${meta.hook ? ` | hook: ${meta.hook}` : ""}${meta.angle ? ` | angle: ${meta.angle}` : ""}`,
          `TITLE: ${text(r["title"])}`,
          `CAPTION: ${text(r["caption"]).slice(0, 900)}`,
          text(r["video_script"]) ? `SCRIPT: ${text(r["video_script"]).slice(0, 900)}` : "",
          flags.length ? `FLAGS (fix these): ${flags.join("; ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");

    const prompt = `BRAND INFORMATION AND PLAYBOOK:\n${opts.brandText.slice(0, 6500)}\n\nPASS MARK: ${pass}\n\nPIECES TO EDIT:\n\n${list}\n\nReturn one item per piece with the same id.`;
    const timeout = Number(process.env["CONTENT_QUALITY_TIMEOUT_MS"] ?? 25000) || 25000;
    const result = await withTimeout(
      chatJSON<{ items?: EditorItem[] }>(EDITOR_SYSTEM, prompt, EDITOR_SCHEMA as never, { reasoningEffort: "low", maxTokens: 4500 }),
      timeout,
    );

    let rewritten = 0;
    let scored = 0;
    let total = 0;
    // Pieces the editor rewrote on style alone (not because a rule flagged them): the original text and
    // score are kept so the rewrite can be re-scored and dropped if it came out worse.
    const originals = new Map<number, { title: unknown; caption: unknown; script: unknown; score: number }>();
    for (const it of result.items ?? []) {
      const r = rows[it.id];
      if (!r) continue;
      scored += 1;
      total += it.score;
      const original = `${text(r["title"])} ${text(r["caption"])} ${text(r["video_script"])}`;
      const allowed = `${opts.brandText} ${original}`;
      const flagged = found.has(it.id);
      let fixed = false;
      if (it.score < pass || flagged) {
        const next = {
          title: plainDashes(it.title.trim()),
          caption: plainDashes(it.caption.trim()),
          script: plainDashes(it.script.trim()),
        };
        const candidate = `${next.title} ${next.caption} ${next.script}`;
        const claimFlagged = (found.get(it.id)?.claims.length ?? 0) > 0;
        const usable =
          (next.title || next.caption || next.script) &&
          (claimFlagged
            ? unsupportedClaims({ title: next.title || r["title"], caption: next.caption || r["caption"], video_script: next.script || r["video_script"], scheduled_date: r["scheduled_date"] }, opts.brandText).length === 0
            : numbersAllowed(withoutListCounts(candidate), allowed)) &&
          clichesIn(candidate).length === 0 &&
          (!next.caption || next.caption.length >= 20);
        if (usable) {
          if (!flagged) originals.set(it.id, { title: r["title"], caption: r["caption"], script: r["video_script"], score: it.score });
          if (next.title) r["title"] = next.title;
          if (next.caption) r["caption"] = next.caption;
          if (next.script && text(r["video_script"])) r["video_script"] = next.script;
          fixed = true;
          rewritten += 1;
        }
      }
      const meta = (r["style_meta"] && typeof r["style_meta"] === "object" ? r["style_meta"] : { v: 1, pillar: "", hook: "" }) as Record<string, unknown>;
      r["style_meta"] = { ...meta, q: { score: it.score, fixed, note: it.issues.slice(0, 140) } };
    }
    // Second look: score the rewritten pieces again and keep the better version of each.
    const reverted = await rescoreRewrites(rows, originals, opts.brandText);
    // Last line of defence: anything still claiming something the brand never said is fixed or cut.
    const fixedClaims = await removeUnsupportedClaims(rows, opts.brandText);
    await improvePosterHeadlines(rows, opts.brandText);
    finalizeRows(rows, opts.brandText);
    const avg = scored ? (total / scored).toFixed(1) : "n/a";
    return { rows, note: `edited ${scored} piece(s), rewrote ${rewritten}, average score ${avg}, flagged by plain checks ${findings.length}, claims removed ${fixedClaims}, rewrites dropped after re-score ${reverted}` };
  } catch (error) {
    finalizeRows(rows, opts.brandText);
    console.warn(`[content-quality] editor pass skipped: ${error instanceof Error ? error.message : String(error)}`);
    return { rows, note: `editor pass skipped: ${error instanceof Error ? error.message : String(error)}` };
  }
}



const RESCORE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, score: { type: "integer" } },
        required: ["id", "score"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const RESCORE_SYSTEM = `You are a strict social media editor for small businesses in India. Score each post from 1 to 10 on: sounds like this brand (voice, dos and don'ts, compliance notes), a first line that stops the scroll, specific rather than generic (real products, places, details from the brand info), natural human rhythm (no stiff or salesy phrasing), and fit for the platform. 7 means "I would post this as it is". ${ENGAGEMENT_RUBRIC} Return one score per id and nothing else.`;

/**
 * The editor's rewrites are scored a second time. A rewrite that scores lower than the original it replaced is
 * dropped, so the editor can only make a piece better, never worse. Fails soft: if the second score cannot be
 * obtained, the rewrite stays (it already passed every plain check). Returns how many rewrites were dropped.
 */
async function rescoreRewrites(
  rows: Row[],
  originals: Map<number, { title: unknown; caption: unknown; script: unknown; score: number }>,
  brandText: string,
): Promise<number> {
  if (!originals.size) return 0;
  try {
    const list = [...originals.keys()]
      .map((i) => {
        const r = rows[i];
        if (!r) return "";
        return [`#${i} ${text(r["type"])}`, `TITLE: ${text(r["title"])}`, `CAPTION: ${text(r["caption"]).slice(0, 900)}`, text(r["video_script"]) ? `SCRIPT: ${text(r["video_script"]).slice(0, 900)}` : ""].filter(Boolean).join("\n");
      })
      .filter(Boolean)
      .join("\n\n");
    const timeout = Number(process.env["CONTENT_QUALITY_TIMEOUT_MS"] ?? 25000) || 25000;
    const result = await withTimeout(
      chatJSON<{ items?: Array<{ id: number; score: number }> }>(
        RESCORE_SYSTEM,
        `BRAND INFORMATION AND PLAYBOOK:\n${brandText.slice(0, 6500)}\n\nPIECES TO SCORE:\n\n${list}\n\nReturn one score per id.`,
        RESCORE_SCHEMA as never,
        { reasoningEffort: "low", maxTokens: 800 },
      ),
      timeout,
    );
    let dropped = 0;
    for (const it of result.items ?? []) {
      const r = rows[it.id];
      const before = originals.get(it.id);
      if (!r || !before) continue;
      const meta = (r["style_meta"] && typeof r["style_meta"] === "object" ? r["style_meta"] : {}) as Record<string, unknown>;
      const q = (meta["q"] && typeof meta["q"] === "object" ? meta["q"] : {}) as Record<string, unknown>;
      if (it.score < before.score) {
        r["title"] = before.title;
        r["caption"] = before.caption;
        if (before.script !== undefined && text(before.script)) r["video_script"] = before.script;
        r["style_meta"] = { ...meta, q: { ...q, score: before.score, fixed: false, dropped: true } };
        dropped += 1;
      } else {
        r["style_meta"] = { ...meta, q: { ...q, score: it.score, first: before.score } };
      }
    }
    return dropped;
  } catch (error) {
    console.warn(`[content-quality] re-score skipped: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
}

const HEADLINE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, headline: { type: "string" } },
        required: ["id", "headline"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const HEADLINE_SYSTEM = `You write the headline printed on a social media poster. For each post write ONE headline of 5 to 9 words that states a specific benefit or fact this business can stand behind, taken from the caption or the brand information. It must read as a complete statement a stranger understands at a glance. It must NOT be a label, topic, teaser or offer name ("10% Off Festive Hampers", "Check Before You Choose", "False Cost Myth Busted", "How It Works", "Meet the team"). No colon labels. No number, price, percentage, duration or promise that is not in the brand information. English only. Return one headline per id.`;

/** Poster headlines of image posts are rewritten as specific statements; a rewrite that breaks a claim rule is dropped. */
async function improvePosterHeadlines(rows: Row[], brandText: string): Promise<void> {
  const targets = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => /post|pinterest/.test(text(r["type"])) && text(r["image_prompt"]).includes("|"));
  if (!targets.length) return;
  try {
    const list = targets
      .map((x, k) => `#${k} ${text(x.r["type"])}\nTITLE: ${text(x.r["title"])}\nCAPTION: ${text(x.r["caption"]).slice(0, 450)}`)
      .join("\n\n");
    const res = await withTimeout(
      chatJSON<{ items?: Array<{ id: number; headline: string }> }>(
        HEADLINE_SYSTEM,
        `BRAND INFORMATION:\n${brandText.slice(0, 4500)}\n\nPOSTS:\n\n${list}\n\nReturn one item per post with the same id.`,
        HEADLINE_SCHEMA as never,
        { reasoningEffort: "low", maxTokens: 3000 },
      ),
      Number(process.env["CONTENT_QUALITY_TIMEOUT_MS"] ?? 25000) || 25000,
    );
    for (const it of res.items ?? []) {
      const x = targets[it.id];
      const h = plainDashes((it.headline ?? "").replace(/["“”]/g, "").trim());
      const words = h.split(/\s+/).filter(Boolean).length;
      if (!x || words < 4 || words > 10 || /[:]/.test(h)) continue;
      const probe = { title: h, caption: "", scheduled_date: text(x.r["scheduled_date"]) };
      if (unsupportedClaims(probe, brandText).some((c) => !/focus keywords/.test(c))) continue;
      const parts = text(x.r["image_prompt"]).split(/\|\|?/).map((v) => v.trim());
      parts[0] = h;
      x.r["image_prompt"] = parts.join(" || ");
    }
  } catch {
    /* the original headlines stay */
  }
}

const CLAIM_FIX_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, title: { type: "string" }, caption: { type: "string" }, script: { type: "string" } },
        required: ["id", "title", "caption", "script"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const CLAIM_FIX_SYSTEM = `You fix social media posts that claim things the business never said. If a piece mentions an offer, quote the brand\'s offer wording exactly, word for word. Include one focus keyword phrase exactly when asked. Write English only. For each piece, rewrite its title, caption and (video only) script so that EVERY number, statistic, saving, user count, percentage, customer story, testimonial, result and festival mention is either taken from the brand information or removed. Keep the same idea, voice and single language; keep a video script's [HOOK]/[BODY]/[CTA] markers. Never invent anything to replace what you remove: say it in general words instead ("many freelancers" is NOT allowed either if the brand did not say it; say what the product does). Return the fixed title, caption and script for every piece.`;

/** Sentences that contain one of the unsupported numbers or a story, removed as a last resort. */
function stripSentences(value: string, offenders: RegExp): string {
  return value
    .split("\n")
    .map((line) => {
      if (/^\s*\[(HOOK|BODY|CTA)\]\s*$/i.test(line)) return line;
      const marker = /^(\s*\[(?:HOOK|BODY|CTA)\]\s*)/i.exec(line)?.[1] ?? "";
      const rest = line.slice(marker.length);
      const kept = rest.split(/(?<=[.!?])\s+/).filter((sentence) => !offenders.test(sentence));
      return kept.length ? `${marker}${kept.join(" ")}` : marker.trim() ? marker : "";
    })
    .join("\n")
    .trim();
}

async function removeUnsupportedClaims(rows: Row[], brandText: string): Promise<number> {
  const first = rows
    .map((r, i) => ({ r, i, claims: unsupportedClaims(r, brandText) }))
    .filter((x) => x.claims.length);
  if (!first.length) return 0;
  let fixed = 0;
  // A piece the first rewrite did not fully clean (a missing focus keyword, say) is written again, up to
  // three tries in all, within a time budget. Later tries start from scratch and vary more.
  const startedAt = Date.now();
  const budgetMs = Number(process.env["CONTENT_RETRY_BUDGET_MS"] ?? 60000) || 60000;
  for (let attempt = 0; attempt < 3; attempt++) {
  if (attempt > 0 && Date.now() - startedAt > budgetMs) break;
  const bad = attempt === 0 ? first : first.map((x) => ({ ...x, claims: unsupportedClaims(x.r, brandText) })).filter((x) => x.claims.length);
  if (!bad.length) break;
  try {
    const list = bad
      .map((x, k) => `#${k} ${text(x.r["type"])} | claims to remove: ${x.claims.join("; ")}\nTITLE: ${text(x.r["title"])}\nCAPTION: ${text(x.r["caption"]).slice(0, 900)}${text(x.r["video_script"]) ? `\nSCRIPT: ${text(x.r["video_script"]).slice(0, 900)}` : ""}`)
      .join("\n\n");
    const res = await withTimeout(
      chatJSON<{ items?: Array<{ id: number; title: string; caption: string; script: string }> }>(
        CLAIM_FIX_SYSTEM,
        `BRAND INFORMATION:\n${brandText.slice(0, 5500)}\n\nPIECES:\n\n${list}\n\n${attempt > 0 ? "An earlier rewrite still broke these rules. Write each piece again from scratch on the same topic, using only facts in the brand information. " : ""}Return one item per piece with the same id.`,
        CLAIM_FIX_SCHEMA as never,
        { reasoningEffort: "low", maxTokens: 3500, ...(attempt > 0 ? { temperature: 0.8 } : {}) },
      ),
      Number(process.env["CONTENT_QUALITY_TIMEOUT_MS"] ?? 25000) || 25000,
    );
    for (const it of res.items ?? []) {
      const x = bad[it.id];
      if (!x) continue;
      const next = { title: plainDashes((it.title ?? "").trim()), caption: plainDashes((it.caption ?? "").trim()), script: plainDashes((it.script ?? "").trim()) };
      const candidate = { ...x.r, title: next.title || x.r["title"], caption: next.caption || x.r["caption"], video_script: next.script && text(x.r["video_script"]) ? next.script : x.r["video_script"] };
      if (unsupportedClaims(candidate, brandText).length === 0 && clichesIn(`${next.title} ${next.caption} ${next.script}`).length === 0) {
        x.r["title"] = candidate.title;
        x.r["caption"] = candidate.caption;
        x.r["video_script"] = candidate.video_script;
        fixed += 1;
      }
    }
  } catch {
    /* fall through to the plain cut below */
  }
  }
  const bad = first;
  // Anything still unsupported: cut the sentences that carry the claim (captions and scripts only).
  for (const x of bad) {
    const remaining = unsupportedClaims(x.r, brandText);
    if (!remaining.length) continue;
    const nums = [...remaining.join(" ").matchAll(/\(([^)]*)\)/g)].flatMap((m) => (m[1] ?? "").split(/,\s*/)).filter(Boolean);
    const offenders = new RegExp([...nums.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), STORY.source, FESTIVAL_RE.source, PLACEHOLDER_RE.source].filter(Boolean).join("|"), "i");
    for (const k of ["caption", "video_script"] as const) if (text(x.r[k])) x.r[k] = stripSentences(text(x.r[k]), offenders);
    // a claim in the title: use the first clean sentence of the caption as the title instead
    if (offenders.test(text(x.r["title"]))) {
      const clean = text(x.r["caption"]).split(/(?<=[.!?])\s+/).map((s) => s.replace(/[#@]\S+/g, "").trim()).find((s) => s.length >= 12 && s.length <= 80 && !offenders.test(s));
      if (clean) x.r["title"] = clean.replace(/[.!?]+$/, "");
    }
    const meta = (x.r["style_meta"] && typeof x.r["style_meta"] === "object" ? x.r["style_meta"] : {}) as Record<string, unknown>;
    const left = unsupportedClaims(x.r, brandText);
    x.r["style_meta"] = { ...meta, claims_left: left.length ? left.join("; ").slice(0, 200) : null };
    if (!left.length) fixed += 1;
  }
  return fixed;
}
