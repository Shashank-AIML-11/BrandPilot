/** Makes sure every caption carries the brand's website and WhatsApp links (both are tappable on most platforms). Pure helpers. */
export function websiteUrl(website: string | null | undefined): string {
  const raw = String(website ?? "").trim();
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/** https://wa.me/<digits> for a phone number. A 10-digit number is taken as Indian (+91). Empty when it is not a usable number. */
export function whatsappLink(number: string | null | undefined): string {
  let digits = String(number ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? `https://wa.me/${digits}` : "";
}

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
}

export interface Contact {
  website?: string | null | undefined;
  whatsapp?: string | null | undefined;
}

/** Appends the website and WhatsApp links (each on its own line) unless the caption already has them. X keeps to 280 characters. */
export function withContact(caption: unknown, contact: Contact, type?: string): string {
  const text = String(caption ?? "").trim();
  const site = websiteUrl(contact.website);
  const wa = whatsappLink(contact.whatsapp);
  const lower = text.toLowerCase();
  const lines: string[] = [];
  if (site && !lower.includes(hostOf(site))) lines.push(`🌐 ${site}`);
  if (wa && !lower.includes(wa.replace("https://", ""))) lines.push(`💬 WhatsApp: ${wa}`);
  if (!lines.length) return text;
  let next = [text, lines.join("\n")].filter(Boolean).join("\n\n");
  if (type === "twitter_post" && next.length > 280) {
    // Keep the website, drop the WhatsApp line, and skip both if there is still no room.
    next = [text, lines.filter((l) => l.startsWith("🌐")).join("\n")].filter(Boolean).join("\n\n");
    if (next.length > 280) return text;
  }
  return next;
}

/** Kept for the website-only callers and tests. */
export function withWebsite(caption: unknown, website: string | null | undefined, type?: string): string {
  return withContact(caption, { website }, type);
}

export function addContactToRows<T extends { caption?: unknown; type?: unknown }>(rows: T[], contact: Contact): T[] {
  return rows.map((r) => ({ ...r, caption: withContact(r.caption, contact, String(r.type ?? "")) }));
}
export const addWebsiteToRows = <T extends { caption?: unknown; type?: unknown }>(rows: T[], website: string | null | undefined): T[] =>
  addContactToRows(rows, { website });
