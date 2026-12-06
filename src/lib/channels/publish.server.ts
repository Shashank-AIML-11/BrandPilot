/** Publishes one content item to a set of channels and records the outcome. */
import { publishToChannel, type PublishItem, type PublishResult } from "./publishers.server";

/** Title the queue writes on a slot the AI failed to fill (see content-queue.server.ts). */
export const FAILED_PLACEHOLDER_TITLE = "Content generation failed";

export async function publishItemToChannels(
  userId: string,
  itemId: string,
  channels: string[],
  opts: { repost?: boolean } = {},
): Promise<{ results: PublishResult[] }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Posting is a paid feature: refuse once the 30-day plan has lapsed.
  const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");
  const entitlement = await getGenerationEntitlement(supabaseAdmin, userId);
  if (entitlement.oneTimePass?.free) {
    throw new Error("Your free week cannot be posted from LOVIZA. Download your content, or choose a plan to post.");
  }

  const { data } = await supabaseAdmin
    .from("content_items")
    .select(
      "id, brand_id, status, type, title, summary, body, caption, hashtags, image_url, video_url, carousel_slides, carousel_image_urls, published_channels, style_meta, reviewed_at",
    )
    .eq("id", itemId)
    .eq("user_id", userId)
    .maybeSingle();

  const item = data as unknown as
    (PublishItem & { published_channels: string[] | null; brand_id: string | null; status: string; style_meta?: { claims_left?: string | null } | null; reviewed_at?: string | null }) | null;
  if (!item) throw new Error("Content not found");

  // A slot the AI never filled is a placeholder, not a post. Never publish it.
  if (item.status === "failed" || item.title === FAILED_PLACEHOLDER_TITLE) {
    throw new Error("This card failed to generate, so there is nothing to post. Delete it and generate again.");
  }

  // A piece the editor could not make faithful to the Brand Profile is not posted until it is edited, regenerated
  // or reviewed by a person (a reviewed card has been accepted as it is).
  if (item.style_meta?.claims_left && !item.reviewed_at) {
    throw new Error(`Held back: this post says something the Brand Profile does not support (${String(item.style_meta.claims_left).slice(0, 160)}). Edit the text or regenerate it.`);
  }

  // Last-line safety gate: never post anything the safety check flags, however it got here.
  const { checkContentSafety } = await import("@/lib/content-safety.server");
  const verdict = await checkContentSafety(item);
  if (!verdict.ok) {
    throw new Error(`Blocked by safety check (${verdict.reason}). This content cannot be posted.`);
  }

  // Every post carries the brand's website and a WhatsApp link, including cards made before this was added.
  try {
    const { withContact } = await import("@/lib/caption-url");
    let brandRow: { website?: string | null; whatsapp_number?: string | null } | null = null;
    if (item.brand_id) {
      const full = await supabaseAdmin.from("brand_profiles").select("website, whatsapp_number" as never).eq("id", item.brand_id).maybeSingle();
      brandRow = (full.data as unknown as typeof brandRow) ?? null;
      if (full.error) {
        const basic = await supabaseAdmin.from("brand_profiles").select("website").eq("id", item.brand_id).maybeSingle();
        brandRow = (basic.data as unknown as typeof brandRow) ?? null;
      }
    }
    const br = brandRow as { website?: string | null; whatsapp_number?: string | null } | null;
    // Links go through the tap counter (/r/<code>) so LOVIZA can learn which posts bring visits and WhatsApp enquiries.
    const tracked = (process.env["TRACKED_LINKS"] ?? "on").trim().toLowerCase() !== "off" && Boolean(item.id);
    const base = (process.env["TRACK_LINK_BASE"] ?? process.env["PUBLIC_APP_URL"] ?? "https://app.loviza.click").replace(/\/$/, "");
    if (br) {
      item.caption = withContact(
        item.caption,
        {
          website: br.website,
          whatsapp: br.whatsapp_number,
          ...(tracked ? { track: { base, itemId: String(item.id), site: (process.env["TRACK_WEBSITE_CLICKS"] ?? "on").trim().toLowerCase() !== "off" } } : {}),
        },
        item.type,
      );
    }
  } catch {
    /* posting continues without the extra lines */
  }

  const already = new Set(item.published_channels ?? []);
  // A repost deliberately sends the card again to channels it already went to.
  const targets = opts.repost ? channels : channels.filter((c) => !already.has(c));
  const results: PublishResult[] = [];

  for (const channel of targets) {
    const result = await publishToChannel(
      supabaseAdmin as never,
      userId,
      channel,
      item,
      item.brand_id,
    );
    results.push(result);
    await supabaseAdmin.from("publish_log").insert({
      user_id: userId,
      content_item_id: item.id,
      channel,
      status: result.ok ? (result.manual ? "manual" : "posted") : "failed",
      external_id: result.externalId ?? "",
      external_url: result.externalUrl ?? "",
      error: result.error ?? "",
    } as never);
    if (result.ok) already.add(channel);
  }

  const succeeded = results.filter((r) => r.ok).length;
  if (succeeded > 0) {
    await supabaseAdmin
      .from("content_items")
      .update({
        status: "posted",
        posted_at: new Date().toISOString(),
        published_channels: Array.from(already),
      } as never)
      .eq("id", item.id);
  }

  await supabaseAdmin
    .from("content_items")
    .update({ publish_attempts: (already.size || 0) + results.length } as never)
    .eq("id", item.id);

  return { results };
}
