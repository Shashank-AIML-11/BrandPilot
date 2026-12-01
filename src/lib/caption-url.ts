/** Makes sure every caption carries the brand's website link. Pure helper (no server imports). */
export function websiteUrl(website: string | null | undefined): string {
  const raw = String(website ?? "").trim();
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
}

/** Appends the website on its own line unless the caption already has it (or X has no room for it). */
export function withWebsite(caption: unknown, website: string | null | undefined, type?: string): string {
  const text = String(caption ?? "").trim();
  const url = websiteUrl(website);
  if (!url) return text;
  if (text.toLowerCase().includes(hostOf(url))) return text;
  const next = text ? `${text}\n\n${url}` : url;
  if (type === "twitter_post" && next.length > 280) return text;
  return next;
}

export function addWebsiteToRows<T extends { caption?: unknown; type?: unknown }>(rows: T[], website: string | null | undefined): T[] {
  return rows.map((r) => ({ ...r, caption: withWebsite(r.caption, website, String(r.type ?? "")) }));
}
