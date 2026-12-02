/**
 * Competitor and market intelligence from public websites. Server-only, fails soft.
 *
 * Reads the website addresses listed under "Competitors" in the Brand Profile, reads each homepage, and has the model
 * write how those competitors position themselves and what gap this brand can own. Names are never used in content.
 * Competitors listed by name only (no address) are not looked up.
 */
import { chatJSON, strategyChatOptions } from "@/lib/ai.server";
import { scanWebsite } from "@/lib/site-scrape.server";

export function competitorUrls(text: string | null | undefined): string[] {
  const found = String(text ?? "").replace(/\S+@\S+/g, " ").match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s,;]*)?/gi) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;)]+$/, "")))].filter((u) => !/@/.test(u)).slice(0, 3);
}

export async function competitorBrief(brand: { business_name?: string | null; description?: string | null; competitors?: string | null }): Promise<string> {
  try {
    const urls = competitorUrls(brand.competitors);
    if (!urls.length) return "";
    const scans = (await Promise.allSettled(urls.map((u) => scanWebsite(u)))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (!scans.length) return "";
    const digest = scans.map((s) => `Site ${s.siteUrl}\nTitle: ${s.meta.title}\nDescription: ${s.meta.description}\nHeadings: ${s.headings.slice(0, 10).join(" | ")}\nText: ${s.pages.map((p) => p.text).join(" ").slice(0, 1200)}`).join("\n\n");
    const out = await chatJSON<{ brief?: string }>(
      "You study competitors' public websites for a small business. Report only what the pages actually say. Never invent facts about them. Never use their names in the brief.",
      `Our brand: ${brand.business_name ?? ""}. ${String(brand.description ?? "").slice(0, 400)}\n\nCompetitor pages:\n${digest}\n\nIn 4 to 6 short lines, without naming any competitor: how they position themselves, what they promise, what content angles they lean on, and ONE or two gaps our brand can own. Plain English.`,
      { type: "object", properties: { brief: { type: "string" } }, required: ["brief"], additionalProperties: false } as never,
      strategyChatOptions(),
    );
    return out.brief?.trim() ? `\nCOMPETITOR READ (from their own public websites; never name them):\n${out.brief.trim()}\n` : "";
  } catch (error) {
    console.error("[competitors] skipped", error instanceof Error ? error.message : error);
    return "";
  }
}
