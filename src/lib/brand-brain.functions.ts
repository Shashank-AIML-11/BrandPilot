import { createServerFn } from "@tanstack/react-start";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import { z } from "zod";

/**
 * Called (without waiting) right after a Brand Profile is saved, so the brand's playbook
 * is rebuilt straight away. Generation also rebuilds a stale playbook by itself, so this
 * is only a head start and may safely fail.
 */
export const refreshBrandPlaybook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    // Paid feature: refuses when there is no plan (or valid one-time pass).
    await (await import("@/lib/generation-entitlements")).getGenerationEntitlement(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadBrand } = await import("@/lib/brand.server");
    const { ensurePlaybook } = await import("@/lib/playbook.server");
    const brand = await loadBrand(supabaseAdmin, context.userId, data.brandId);
    if (!brand) return { ok: false as const };
    const playbook = await ensurePlaybook(supabaseAdmin, brand as never);
    // Head start for the reels: fetch relevant stock clips for this brand's filmable subjects now.
    if (playbook?.photo_subjects?.length) {
      const { prefetchFootage } = await import("@/lib/stock-media.server");
      const own = String((brand as Record<string, unknown>)["products_services"] ?? "").split(/[,;\n]/).map((s) => s.trim()).filter((s) => s.length > 3).slice(0, 4);
      await prefetchFootage(supabaseAdmin as never, { userId: context.userId, brandId: data.brandId, subjects: [...playbook.photo_subjects, ...own] });
    }
    return { ok: !!playbook };
  });

/**
 * Called after Save Profile (and repeated by the page until it reports done): tops this brand's own library up to
 * 50 relevant photos and 50 relevant clips of free stock, saved permanently for content generation to use first.
 */
export const fillBrandStockLibrary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ brandId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    // Paid feature: refuses when there is no plan (or valid one-time pass).
    await (await import("@/lib/generation-entitlements")).getGenerationEntitlement(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadBrand } = await import("@/lib/brand.server");
    const brand = await loadBrand(supabaseAdmin, context.userId, data.brandId);
    if (!brand) return { ok: false as const, photos: 0, clips: 0, savedPhotos: 0, savedClips: 0, done: true };
    await (await import("@/lib/spend-guard.server")).setSpendContext(data.brandId, context.userId);
    const { fillStockLibrary } = await import("@/lib/stock-media.server");
    const r = await fillStockLibrary(supabaseAdmin as never, { userId: context.userId, brandId: data.brandId, brand });
    return { ok: true as const, ...r };
  });
