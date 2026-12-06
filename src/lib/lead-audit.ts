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

export interface AuditCheck {
  key: string;
  label: string;
  ok: boolean;
  tip: string;
}

/** The owner-facing website checklist: every check with a pass or fix, plus a score out of the number of checks. */
export function siteChecklist(site: SiteFacts): { checks: AuditCheck[]; passed: number } {
  const checks: AuditCheck[] = [
    { key: "https", label: "Secure address (https)", ok: site.https, tip: "Move the website to https so browsers do not show a warning to visitors." },
    { key: "mobile", label: "Works on phones", ok: site.viewport, tip: "Most of your customers browse on a phone. Ask your web developer to make the site mobile friendly." },
    { key: "title", label: "Clear page title", ok: site.title.length >= 15, tip: "Use a title with your business name and what you do, for example \"Glow Salon, hair and bridal in Indiranagar\"." },
    { key: "description", label: "Google description", ok: site.metaDescription.length >= 50, tip: "Add a one or two line description (50 to 160 characters) so your site reads well in Google results." },
    { key: "heading", label: "Main heading", ok: site.h1Count === 1, tip: site.h1Count === 0 ? "Add one clear main heading on the first screen." : "Keep a single main heading per page." },
    { key: "contact", label: "WhatsApp or call button", ok: site.contactLink, tip: "Add a WhatsApp or tap-to-call button so customers can reach you in one tap." },
    { key: "preview", label: "Share preview image", ok: site.ogImage, tip: "Set a preview image so links look good when shared on WhatsApp and Instagram." },
    { key: "social", label: "Social page links", ok: site.social, tip: "Link your Instagram and Facebook pages from the website." },
    { key: "schema", label: "Business details for Google", ok: site.jsonLd, tip: "Add business details Google can read, such as address, hours and phone." },
  ];
  return { checks, passed: checks.filter((c) => c.ok).length };
}
