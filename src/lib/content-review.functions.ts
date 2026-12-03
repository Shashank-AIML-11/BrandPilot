import { createServerFn } from "@tanstack/react-start";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";

/** Cheap text rewrites allowed per card per week (root is unlimited). */
export const REWRITES_PER_CARD = 3;

// The generated DB types predate repeat_of / style_meta, so these handlers use an untyped client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = import("@supabase/supabase-js").SupabaseClient<any>;
interface Row {
  id: string;
  type: string;
  status: string;
  brand_id: string | null;
  scheduled_date: string;
  repeat_of: string | null;
  title: string;
  summary: string | null;
  caption: string | null;
  hashtags: string | null;
  body: string | null;
  video_script: string | null;
  style_meta: Record<string, unknown> | null;
}

const idInput = z.object({ itemId: z.string().uuid() });

/** Monday (YYYY-MM-DD) of the week a date falls in. */
function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Reject a card during manual review: removes it and its weekly repeats. Free.
 * Rejecting a repeat removes the whole group (the original and every repeat).
 */
export const rejectContentItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => idInput.parse(input))
  .handler(async ({ data, context }) => {
    const { data: item, error } = await (context.supabase as unknown as Db)
      .from("content_items")
      .select("id, status, repeat_of")
      .eq("id", data.itemId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!item) throw new Error("Card not found.");
    if (item.status === "posted") throw new Error("A posted card cannot be rejected.");
    const rootId = item.repeat_of ?? item.id;
    // Repeats are removed by the ON DELETE CASCADE on repeat_of.
    const { error: delError } = await (context.supabase as unknown as Db)
      .from("content_items")
      .delete()
      .eq("id", rootId)
      .eq("user_id", context.userId);
    if (delError) throw new Error(delError.message);
    return { removedId: rootId };
  });

/**
 * Rewrite only the text of a card (one cheap AI call). Media is kept. Repeats pick the new
 * text up straight away. Capped per card per week, unless the account is root.
 */
export const rewriteContentItemText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => idInput.parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { chatJSON } = await import("@/lib/ai.server");
    const { brandContext, SYSTEM_PROMPT, isVideoType } = await import("@/lib/content.server");
    const { loadBrand } = await import("@/lib/brand.server");
    const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");
    const { syncRepeats } = await import("@/lib/weekly-repeats.server");

    const { data: found, error } = await (context.supabase as unknown as Db)
      .from("content_items")
      .select("*")
      .eq("id", data.itemId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!found) throw new Error("Card not found.");

    // A repeat mirrors its original, so rewrite the original.
    let item: Row = found as unknown as Row;
    if (found.repeat_of) {
      const { data: orig } = await (context.supabase as unknown as Db)
        .from("content_items")
        .select("*")
        .eq("id", found.repeat_of)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (!orig) throw new Error("The original card was not found.");
      item = orig as unknown as Row;
    }
    if (item.status === "posted") throw new Error("A posted card cannot be rewritten.");
    if (item.status === "draft") throw new Error("This card is still being generated.");

    const entitlement = await getGenerationEntitlement(context.supabase, context.userId);
    const meta = item.style_meta ?? {};
    const week = weekKey(item.scheduled_date);
    const prev = (meta["rewrites"] ?? {}) as { week?: string; n?: number };
    const used = prev.week === week ? (prev.n ?? 0) : 0;
    if (!entitlement.isRoot && used >= REWRITES_PER_CARD) {
      throw new Error(`You have used all ${REWRITES_PER_CARD} text rewrites for this card this week.`);
    }

    const brand = await loadBrand(context.supabase, context.userId, item.brand_id);
    if (!brand) throw new Error("Brand profile not found.");

    const video = isVideoType(item.type);
    const prompt = `${brandContext(brand as never)}

Rewrite the text of ONE existing ${item.type} post. Keep the same topic and the same facts; use a fresh angle and fresh wording, as a different, better take. The picture/video stays as it is, so the text must still fit it.

CURRENT POST
Title: ${item.title}
Summary: ${item.summary ?? ""}
Caption: ${item.caption ?? ""}
Hashtags: ${item.hashtags ?? ""}
${item.type === "blog" ? `Body: ${item.body ?? ""}\n` : ""}${video ? `Script: ${item.video_script ?? ""}\n` : ""}
Return JSON with title, summary, caption, hashtags${item.type === "blog" ? ", body" : ""}${video ? ", script" : ""}. Use "" for any field you are not rewriting.`;

    const props: Record<string, unknown> = {
      title: { type: "string" },
      summary: { type: "string" },
      caption: { type: "string" },
      hashtags: { type: "string" },
      body: { type: "string" },
      script: { type: "string" },
    };
    const out = await chatJSON<Record<string, string>>(SYSTEM_PROMPT, prompt, {
      type: "object",
      properties: props,
      required: Object.keys(props),
      additionalProperties: false,
    });

    const pick = (key: string, old: string | null | undefined) => {
      const v = typeof out[key] === "string" ? out[key].trim() : "";
      return v || old || "";
    };
    const patch: Record<string, unknown> = {
      title: pick("title", item.title),
      summary: pick("summary", item.summary),
      caption: pick("caption", item.caption),
      hashtags: pick("hashtags", item.hashtags),
      style_meta: { ...meta, rewrites: { week, n: used + 1 } },
    };
    if (item.type === "blog") patch["body"] = pick("body", item.body);
    if (video) patch["video_script"] = pick("script", item.video_script);

    const { error: upError } = await supabaseAdmin.from("content_items").update(patch as never).eq("id", item.id);
    if (upError) throw new Error(upError.message);
    try {
      await syncRepeats(supabaseAdmin, context.userId);
    } catch (e) {
      console.warn("[rewrite] repeat sync failed", e);
    }
    return {
      itemId: item.id,
      left: entitlement.isRoot ? null : Math.max(0, REWRITES_PER_CARD - (used + 1)),
    };
  });
