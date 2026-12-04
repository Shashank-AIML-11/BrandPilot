import { createFileRoute } from "@tanstack/react-router";

/**
 * Tracked caption links: /r/<code>. Counts the tap (people only, never link-preview robots) against the post that
 * carried the link, then forwards to the brand's own website or WhatsApp. Public by design; it only ever redirects to
 * the brand's saved website or WhatsApp number.
 */
async function handle(request: Request, code: string) {
  const { parseTrackedCode, isBotAgent, withUtm, idRangeForPrefix } = await import("@/lib/tracked-links");
  const { websiteUrl, whatsappLink } = await import("@/lib/caption-url");
  const home = (process.env["PUBLIC_APP_URL"] ?? "https://app.loviza.click").replace(/\/$/, "");
  const { rateLimited } = await import("@/lib/rate-limit.server");
  if (rateLimited(request, "tracked-link", 120)) return new Response("Too many requests", { status: 429 });
  const parsed = parseTrackedCode(code);
  if (!parsed) return Response.redirect(home, 302);

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
  let item: { id: string; user_id: string | null; brand_id: string | null } | null = null;
  if ("itemId" in parsed) {
    item = (await db.from("content_items").select("id, user_id, brand_id").eq("id", parsed.itemId).maybeSingle()).data;
  } else {
    const { lo, hi } = idRangeForPrefix(parsed.prefix);
    item = (await db.from("content_items").select("id, user_id, brand_id").gte("id", lo).lte("id", hi).order("created_at", { ascending: false }).limit(1).maybeSingle()).data;
  }
  if (!item) return Response.redirect(home, 302);
  const itemId = item.id;

  type BrandBits = { business_name?: string | null; website?: string | null; whatsapp_number?: string | null };
  let brand = null as BrandBits | null;
  if (item.brand_id) {
    const full = await db.from("brand_profiles").select("business_name, website, whatsapp_number").eq("id", item.brand_id).maybeSingle();
    brand = full.data as BrandBits | null;
    if (full.error) {
      const basic = await db.from("brand_profiles").select("business_name, website").eq("id", item.brand_id).maybeSingle();
      brand = basic.data as BrandBits | null;
    }
  }

  let target = "";
  if (parsed.kind === "site") {
    const site = websiteUrl(brand?.website);
    if (site) target = withUtm(site, itemId);
  } else {
    const wa = whatsappLink(brand?.whatsapp_number);
    if (wa) {
      const ref = itemId.slice(0, 4).toUpperCase();
      const text = `Hi${brand?.business_name ? ` ${brand.business_name}` : ""}, I saw your post and would like to know more. (ref ${ref})`;
      target = `${wa}?text=${encodeURIComponent(text)}`;
    }
  }
  if (!target) return Response.redirect(home, 302);

  if (!isBotAgent(request.headers.get("user-agent"))) {
    const { error } = await db.from("link_clicks").insert({
      item_id: item.id,
      brand_id: item.brand_id ?? null,
      user_id: item.user_id ?? null,
      kind: parsed.kind,
    });
    if (error) console.error("[tracked-link] could not record the tap", error.message);
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/r/$code")({
  server: {
    handlers: {
      GET: ({ request, params }) => handle(request, params.code),
    },
  },
});
