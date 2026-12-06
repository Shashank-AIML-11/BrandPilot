/**
 * Lead helpers. Pure (no server imports), so they are safe to test.
 */
export interface PlaceFacts {
  rating?: number | null;
  reviews?: number | null;
  photos?: number | null;
  website?: string | null;
  phone?: string | null;
}

/** Indian mobile number as digits with country code (91XXXXXXXXXX), or null for landlines and anything unreadable. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const raw = String(phone ?? "").trim();
  const d = raw.replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  if (!/^[6-9]\d{9}$/.test(ten)) return null;
  if (/\s/.test(raw)) {
    // Google writes mobiles as 5+5 digits (98765 43210) and landlines with a short area code first (80 4123 4567).
    const groups = raw.replace(/^\+?91\s*/, "").replace(/^0/, "").trim().split(/\s+/);
    if (groups.length >= 2 && groups[0]!.length !== 5) return null;
  } else if (/^(79|80)[2-6]/.test(ten)) {
    return null; // Ahmedabad and Bengaluru landlines written without spaces
  }
  return `91${ten}`;
}

export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const n = whatsappNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

/** A Google search that finds the business's Instagram page. Instagram itself has no lookup we may use. */
export function instagramSearchLink(name: string, address?: string | null): string {
  const area = (address ?? "").split(",").slice(-3, -2)[0]?.trim() ?? "";
  return `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com "${name}" ${area}`.trim())}`;
}

/** Higher is a better fit for a content tool: thin online presence but a real, reachable business. */
export function scoreLead(p: PlaceFacts): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  if (!p.website) { score += 3; reasons.push("no website"); }
  const reviews = p.reviews ?? 0;
  if (reviews < 30) { score += 2; reasons.push("few reviews"); }
  if ((p.rating ?? 5) < 4.2 && reviews >= 5) { score += 1; reasons.push("rating under 4.2"); }
  if ((p.photos ?? 0) <= 3) { score += 2; reasons.push("few photos"); }
  if (whatsappNumber(p.phone)) { score += 2; reasons.push("mobile number"); }
  return { score: Math.min(10, score), reasons };
}

export const LEAD_STATUSES = ["new", "messaged", "replied", "free_week", "paid", "skipped"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Plain message used when the AI writer is unavailable. */
export function fallbackMessage(name: string, hinglish: boolean, fixes = 0): string {
  if (fixes > 0) {
    return hinglish
      ? `Hi, main Shashank hoon, LOVIZA se. Maine ${name} ki Google listing aur website dekhi, aur ${fixes} chhoti cheezein mili jo aur customers la sakti hain. Main woh aapko ek hafte ke free social media content ke saath bhej dunga. Bhej doon?`
      : `Hi, this is Shashank from LOVIZA. I had a quick look at ${name}'s Google listing and website and found ${fixes} small things that could bring in more customers. I'll share them along with a free week of social media content. Shall I send them over?`;
  }
  return hinglish
    ? `Hi, main Shashank hoon, LOVIZA se. ${name} ke liye main ek hafte ka social media content free mein bana dena chahta hoon, bas aapki website ya details chahiye. Kya main bana doon?`
    : `Hi, this is Shashank from LOVIZA. I'd like to make a full week of social media content for ${name} for free, just from your website or a few details. Shall I go ahead?`;
}
