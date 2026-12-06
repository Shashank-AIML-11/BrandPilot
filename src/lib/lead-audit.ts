/**
 * Lead audit helpers. Pure (no server imports), so they are safe to test.
 * Turns facts from a business's Google listing and website into up to three kindly worded quick fixes.
 */
import type { PlaceFacts } from "@/lib/leads-score";

export interface SiteFacts {
  https: boolean;
  title: string;
  metaDescription: string;
  viewport: boolean;
  h1Count: number;
  ogImage: boolean;
  jsonLd: boolean;
  social: boolean;
  contactLink: boolean;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').trim();

function metaContent(html: string, attr: "name" | "property", value: string): string {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const key = tag.match(new RegExp(`${attr}\\s*=\\s*["']${value}["']`, "i"));
    if (!key) continue;
    const content = tag.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
    return decode(content?.[1] ?? content?.[2] ?? "");
  }
  return "";
}

/** Reads the handful of search and sharing basics from a page's HTML. */
export function analyzeHtml(html: string, finalUrl: string): SiteFacts {
  const head = html.slice(0, 400_000);
  const title = decode((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " "));
  return {
    https: /^https:/i.test(finalUrl),
    title,
    metaDescription: metaContent(head, "name", "description"),
    viewport: /<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(head),
    h1Count: (head.match(/<h1\b/gi) ?? []).length,
    ogImage: metaContent(head, "property", "og:image") !== "",
    jsonLd: /<script\b[^>]*application\/ld\+json/i.test(head),
    social: /(instagram\.com|facebook\.com|fb\.com)\//i.test(head),
    contactLink: /(wa\.me\/|api\.whatsapp\.com|href\s*=\s*["']tel:)/i.test(head),
  };
}

/** Up to `max` specific, friendly fixes, most useful first. `site` is null when there is no website or it could not be read. */
export function auditFindings(place: PlaceFacts, site: SiteFacts | null, max = 3): string[] {
  const out: string[] = [];
  const noSite = !place.website;
  if (noSite) out.push("Adding a simple website link to the Google listing, so customers can see services and prices");
  if ((place.photos ?? 0) <= 3) out.push("Adding more real photos to the Google listing, since customers look at photos first");
  if ((place.reviews ?? 0) < 30) out.push("A short, friendly way to ask happy customers for Google reviews");
  if (site) {
    if (!site.viewport) out.push("Making the website easier to read on a phone");
    if (!site.https) out.push("Moving the website to a secure https address");
    if (!site.metaDescription) out.push("Adding a one-line description so the website shows well on Google");
    else if (site.metaDescription.length < 50) out.push("Making the website's Google description a little fuller");
    if (!site.title || site.title.length < 15) out.push("Giving the website a clearer title, with the business name and what it does");
    if (site.h1Count === 0) out.push("Adding a clear main heading to the website's first screen");
    if (!site.contactLink) out.push("Putting a WhatsApp or call button on the website");
    if (!site.ogImage) out.push("Setting a preview image so links look good when shared on WhatsApp and Instagram");
    if (!site.social) out.push("Linking the Instagram page from the website");
    if (!site.jsonLd) out.push("Adding business details to the website that Google can read, like address and hours");
  }
  return out.slice(0, max);
}
