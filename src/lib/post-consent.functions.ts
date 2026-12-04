import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";
import { POST_WITHOUT_REVIEW_TEXT } from "@/lib/post-consent";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = import("@supabase/supabase-js").SupabaseClient<any>;

/**
 * Records, for the legal file, that the owner chose to post cards that were not reviewed.
 * Stores who, when, from where, the exact wording, and a snapshot of each card (text included) as it
 * stood at that moment. Append-only. The caller must not post if this fails.
 */
export const recordPostWithoutReviewConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ itemIds: z.array(z.string().uuid()).min(1).max(200) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await (context.supabase as unknown as Db)
      .from("content_items")
      .select("id, brand_id, type, title, caption, hashtags, scheduled_date, reviewed_at, style_meta")
      .in("id", data.itemIds)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    const cards = (rows ?? []) as Array<{
      id: string; brand_id: string | null; type: string; title: string; caption: string | null; hashtags: string | null;
      scheduled_date: string; reviewed_at: string | null; style_meta: { claims_left?: string | null } | null;
    }>;
    if (cards.length === 0) throw new Error("No cards found to record consent for.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: u } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const forwarded = getRequestHeader("x-forwarded-for") ?? "";
    const ip = forwarded.split(",")[0]?.trim() || getRequestHeader("x-real-ip") || null;
    const brandIds = [...new Set(cards.map((c) => c.brand_id).filter(Boolean))];

    const { data: saved, error: insertError } = await (supabaseAdmin as unknown as Db)
      .from("post_consents")
      .insert({
        user_id: context.userId,
        user_email: u?.user?.email ?? null,
        brand_id: brandIds.length === 1 ? brandIds[0] : null,
        consent_type: "post_without_review",
        consent_text: POST_WITHOUT_REVIEW_TEXT,
        item_count: cards.length,
        items: cards.map((c) => ({
          id: c.id,
          brand_id: c.brand_id,
          type: c.type,
          title: c.title,
          scheduled_date: c.scheduled_date,
          reviewed: Boolean(c.reviewed_at),
          held_back_reason: c.style_meta?.claims_left ?? null,
          caption: (c.caption ?? "").slice(0, 1500),
          hashtags: c.hashtags,
        })),
        ip_address: ip,
        user_agent: (getRequestHeader("user-agent") ?? "").slice(0, 300) || null,
      })
      .select("id")
      .single();
    if (insertError) throw new Error(insertError.message);
    return { id: (saved as { id: string }).id };
  });
