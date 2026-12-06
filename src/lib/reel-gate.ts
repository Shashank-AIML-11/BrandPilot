/**
 * Reel script gate. Pure (no server imports), so it is safe to test.
 * Finds scenes a viewer would call generic: the stock phrases every AI marketing script uses, a hook that is
 * too long to stop a scroll, or a middle scene that shares no word with the brand itself.
 */
export interface GateScene {
  voice?: unknown;
  title?: unknown;
  sub?: unknown;
}

const GENERIC_RES: RegExp[] = [
  /\b(boost|transform|streamline|elevate|unlock|supercharge|revolutioni[sz]e|effortless(?:ly)?|seamless(?:ly)?|unstoppable|game[- ]chang(?:er|ing))\b/i,
  /stop wasting time/i,
  /simple marketing solutions?/i,
  /watch your (?:brand|business) grow/i,
  /marketing should be simple/i,
  /your (?:brand|business) deserves/i,
  /(?:take|bring) your .{0,25} to the next level/i,
  /in today'?s (?:digital|fast[- ]paced|competitive)/i,
  /all[- ]in[- ]one (?:solution|platform)/i,
  /\bgrow your (?:brand|business)\b/i,
];

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const txt = (v: unknown) => String(v ?? "").replace(/\*+/g, "").trim();

export interface GateFinding {
  index: number;
  why: string;
}

/** brandWords: lower-case words from the brand name, products and services (words of 4+ letters). */
export function genericScenes(scenes: GateScene[], brandWords: string[] = []): GateFinding[] {
  const out: GateFinding[] = [];
  const own = new Set(brandWords.map((w) => w.toLowerCase()));
  scenes.forEach((sc, i) => {
    const voice = txt(sc.voice);
    const all = `${voice} ${txt(sc.title)} ${txt(sc.sub)}`;
    if (/(?:\b(?:inr|rs)\.?|₹)(?!\s*\d)/i.test(all) || /\b(?:for|at|only|just)\s+(?:just\s+)?(?:inr|rs\.?|rupees)\s*(?:[.,!?]|$)/i.test(all)) {
      out.push({ index: i, why: "mentions a price without the amount; write the exact figure from the brand information or leave the price out" });
      return;
    }
    const hit = GENERIC_RES.find((re) => re.test(all));
    if (hit) {
      out.push({ index: i, why: `uses a stock phrase ("${(all.match(hit)?.[0] ?? "").slice(0, 40)}")` });
      return;
    }
    if (i === 0 && words(voice).length > 10) {
      out.push({ index: i, why: "the hook is too long; it must be 8 words or fewer" });
      return;
    }
    if (i > 0 && i < scenes.length - 1 && own.size >= 3) {
      const mine = words(all.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ")).some((w) => own.has(w));
      if (!mine && words(voice).length >= 6) out.push({ index: i, why: "says nothing specific to this brand" });
    }
  });
  return out;
}

/** Words of 4+ letters from brand text, for the gate. */
export function brandWordsOf(text: string, max = 80): string[] {
  const seen = new Set<string>();
  for (const w of text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/)) {
    if (w.length >= 4 && !/^(this|that|with|your|from|have|will|they|their|about|more|also|what|when|where|which|brand|business|service|services|product|products)$/.test(w)) seen.add(w);
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** Feedback text appended to the writer prompt for the one retry. */
export function gateFeedback(f: GateFinding[], scenes: GateScene[]): string {
  const lines = f.slice(0, 6).map((x) => `- Scene ${x.index + 1} ("${txt(scenes[x.index]?.voice).slice(0, 80)}") ${x.why}`);
  return `REWRITE NEEDED. A first draft was rejected as generic:\n${lines.join("\n")}\nWrite the whole video again. Every scene must name a real product, step, customer situation or number from the brand information, and the hook must be 8 words or fewer.\n`;
}
