/**
 * Outreach lead finder. Server-only.
 *   GOOGLE_PLACES_API_KEY   required (Places API (New) enabled on the Google Cloud project)
 *   PLACES_DAILY_SEARCH_CAP search requests a day, default 100
 * Uses the official Places API only. Messages are never sent from here: the admin presses a WhatsApp button
 * that opens the chat with the message filled in, so every message is sent by a person.
 */
import { chatJSON } from "@/lib/ai.server";
import { fallbackMessage, scoreLead } from "@/lib/leads-score";
import { recordSpend, spendGuard } from "@/lib/spend-guard.server";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const FIELDS = [
  "places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber", "places.internationalPhoneNumber",
  "places.websiteUri", "places.rating", "places.userRatingCount", "places.googleMapsUri", "places.photos",
  "places.primaryTypeDisplayName", "places.businessStatus", "nextPageToken",
].join(",");

export interface FoundPlace {
  place_id: string;
  name: string;
  category: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  maps_url: string | null;
  rating: number | null;
  reviews: number | null;
  photos: number | null;
}

type RawPlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  photos?: unknown[];
  primaryTypeDisplayName?: { text?: string };
  businessStatus?: string;
};

export function placesConfigured(): boolean {
  return Boolean(process.env["GOOGLE_PLACES_API_KEY"]?.trim());
}

/** One to three pages (20 places each) of Google Maps results for a plain search like "cafes in Whitefield Bengaluru". */
export async function searchPlaces(query: string, pages: number): Promise<FoundPlace[]> {
  const key = process.env["GOOGLE_PLACES_API_KEY"]?.trim();
  if (!key) throw new Error("GOOGLE_PLACES_API_KEY is not set in Vercel yet.");
  const out: FoundPlace[] = [];
  let token: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    await spendGuard("places_search");
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS },
      body: JSON.stringify({ textQuery: query, regionCode: "IN", languageCode: "en", pageSize: 20, ...(token ? { pageToken: token } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`Google Places said ${res.status}: ${body}`);
    }
    await recordSpend("places_search", { units: 1, meta: query.slice(0, 80) });
    const json = (await res.json()) as { places?: RawPlace[]; nextPageToken?: string };
    for (const p of json.places ?? []) {
      if (!p.id || !p.displayName?.text) continue;
      if (p.businessStatus && p.businessStatus !== "OPERATIONAL") continue;
      out.push({
        place_id: p.id,
        name: p.displayName.text,
        category: p.primaryTypeDisplayName?.text ?? null,
        address: p.formattedAddress ?? null,
        phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
        website: p.websiteUri ?? null,
        maps_url: p.googleMapsUri ?? null,
        rating: typeof p.rating === "number" ? p.rating : null,
        reviews: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
        photos: Array.isArray(p.photos) ? p.photos.length : null,
      });
    }
    token = json.nextPageToken;
    if (!token) break;
  }
  return out;
}

const MESSAGE_SCHEMA = {
  type: "object",
  properties: {
    messages: {
      type: "array",
      items: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"], additionalProperties: false },
    },
  },
  required: ["messages"],
  additionalProperties: false,
} as const;

const MESSAGE_SYSTEM = `You write the first message from Shashank, founder of LOVIZA, to a small local business owner in India. LOVIZA makes a week of social media posts and reels for a business from its website and a few details. The offer is a FREE week of content so they can see it.
Rules: 30 to 50 words. Greet by the business name. Say one friendly thing about what kind of business it is (for example "your salon", "your classes"). NEVER mention ratings, reviews, photos, followers, a missing website or anything that could sound like criticism. Offer to make the free week for them, just from their website or a few details they share. End with one easy question. Sign off "Shashank, LOVIZA". No prices, no numbers, no guarantees, no claims about results, no emoji, no hype words (boost, transform, unlock, game-changer). Sound like a person typing on WhatsApp. If the language is "hinglish", write Roman-script Hinglish; otherwise plain English.`;

const AUDIT_RULE = `
Some businesses below have "audit: N quick fixes". For those, say you had a quick look at their Google listing and website and found N small things that could bring in more customers, and that you will share them along with the free week. Use the exact number N. Never name or describe the fixes in this first message, and keep it friendly, never critical.`;

export type MessageLead = FoundPlace & { reasons: string[]; findings?: string[] };

/** One AI call for a batch of leads; any lead the AI skips gets a plain template. Never throws. */
export async function writeMessages(leads: MessageLead[], hinglish: boolean): Promise<string[]> {
  const fallback = leads.map((l) =>
    l.findings?.length ? fallbackMessage(l.name, hinglish, l.findings.length) : fallbackMessage(l.name, hinglish),
  );
  if (!leads.length) return fallback;
  try {
    const list = leads
      .map((l, i) => `${i}. ${l.name} (${l.category ?? "business"})${l.findings?.length ? ` audit: ${l.findings.length} quick fixes` : ""}`)
      .join("\n");
    const out = await chatJSON<{ messages?: Array<{ id: number; text: string }> }>(
      leads.some((l) => l.findings?.length) ? MESSAGE_SYSTEM + AUDIT_RULE : MESSAGE_SYSTEM,
      `Language: ${hinglish ? "hinglish" : "english"}\nBusinesses:\n${list}\n\nReturn one message per id.`,
      MESSAGE_SCHEMA as unknown as Record<string, unknown>,
    );
    const result = [...fallback];
    for (const m of out.messages ?? []) {
      const text = String(m.text ?? "").replace(/\s+\n/g, "\n").trim();
      if (text.length >= 40 && text.length <= 600 && result[m.id] !== undefined) result[m.id] = text;
    }
    return result;
  } catch (error) {
    console.error("[leads] message writer failed, using plain messages", error);
    return fallback;
  }
}

export { scoreLead };
