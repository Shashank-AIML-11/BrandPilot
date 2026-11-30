import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { requireApproved as requireSupabaseAuth } from "@/integrations/supabase/approved-middleware";
import type { ChannelConnectionStatus } from "@/lib/channels/config";
import type { PublishResult } from "@/lib/channels/publishers.server";

function originFromRequest(): string {
  const origin = getRequestHeader("origin");
  if (origin) return origin.replace(/\/$/, "");
  const host = getRequestHeader("host") ?? "";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  return `${proto}://${host}`;
}

/** Resolves which of the user's brands a channel action is for (defaults to the oldest). */
async function resolveBrandId(userId: string, brandId?: string): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadBrand } = await import("@/lib/brand.server");
  const brand = await loadBrand(supabaseAdmin as never, userId, brandId ?? null);
  return brand?.id ?? null;
}

export const listChannelConnections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { brandId?: string } | undefined) => input ?? {})
  .handler(async ({ data, context }): Promise<ChannelConnectionStatus[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const brandId = await resolveBrandId(context.userId, data.brandId);
    let query = supabaseAdmin
      .from("channel_connections")
      .select("channel, account_name, status, token_expires_at, meta")
      .eq("user_id", context.userId);
    if (brandId) query = query.eq("brand_id", brandId);
    const { data: rows } = await query;

    return ((rows ?? []) as unknown as Array<{
      channel: string;
      account_name: string;
      status: string;
      token_expires_at: string | null;
      meta: Record<string, unknown>;
    }>).map((row) => ({
      channel: row.channel,
      connected: row.status === "connected",
      accountName: row.account_name,
      status: row.status,
      expiresAt: row.token_expires_at,
      meta: Object.fromEntries(
        Object.entries(row.meta ?? {}).map(([k, v]) => [k, String(v ?? "")]),
      ),
    }));
  });

export const startChannelAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { channel: string; brandId?: string }) => {
    if (!input?.channel) throw new Error("Channel is required");
    return input;
  })
  .handler(async ({ data, context }) => {
    const { buildAuthUrl } = await import("@/lib/channels/oauth.server");
    const brandId = await resolveBrandId(context.userId, data.brandId);
    const url = await buildAuthUrl({
      channel: data.channel,
      userId: context.userId,
      ...(brandId ? { brandId } : {}),
      origin: originFromRequest(),
    });
    return { url };
  });

export const disconnectChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { channel: string; brandId?: string }) => input)
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const brandId = await resolveBrandId(context.userId, data.brandId);
    let del = supabaseAdmin
      .from("channel_connections")
      .delete()
      .eq("user_id", context.userId)
      .eq("channel", data.channel);
    if (brandId) del = del.eq("brand_id", brandId);
    await del;
    return { ok: true };
  });

export const saveBlogSite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      brandId?: string;
      platform: string;
      url?: string;
      username?: string;
      secret?: string;
      collectionId?: string;
      blogId?: string;
    }) => input,
  )
  .handler(async ({ data, context }) => {
    const { BLOG_PLATFORMS, verifyBlogSite } = await import("@/lib/channels/blog-sites.server");
    const platform = data.platform as (typeof BLOG_PLATFORMS)[number];
    if (!(BLOG_PLATFORMS as readonly string[]).includes(platform)) throw new Error("Choose a platform");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const brandId = await resolveBrandId(context.userId, data.brandId);
    if (!brandId) throw new Error("Create your brand profile first.");

    let url = (data.url ?? "").trim();
    const secret = (data.secret ?? "").trim();
    if (platform === "hosted") {
      url = `${originFromRequest()}/api/public/blog/${brandId}`;
    } else {
      if (!/^https?:\/\//i.test(url) && platform !== "shopify") throw new Error("Enter the full address starting with https://");
      if (platform === "shopify" && !url) throw new Error("Enter your store address, e.g. mystore.myshopify.com");
      if (platform !== "webhook" && !secret) throw new Error("Enter the key / token / password for this platform");
      if (platform === "wordpress" && !(data.username ?? "").trim()) throw new Error("Enter your WordPress username");
      if (platform === "webflow" && !(data.collectionId ?? "").trim()) throw new Error("Enter your Webflow blog Collection ID");
    }

    const cfg = {
      platform,
      url,
      username: (data.username ?? "").trim(),
      secret,
      collectionId: (data.collectionId ?? "").trim(),
      blogId: (data.blogId ?? "").trim(),
    };
    await verifyBlogSite(cfg);

    const { encryptToken } = await import("@/lib/channels/crypto.server");
    const host = (() => {
      try {
        return new URL(/^https?:/i.test(url) ? url : `https://${url}`).host;
      } catch {
        return url;
      }
    })();
    const { error } = await supabaseAdmin.from("channel_connections").upsert(
      {
        user_id: context.userId,
        brand_id: brandId,
        channel: "Website",
        account_id: url,
        account_name: host,
        access_token: await encryptToken(secret || "LOVIZA"),
        refresh_token: "",
        scopes: "",
        meta: {
          platform,
          url,
          username: cfg.username,
          collection_id: cfg.collectionId,
          blog_id: cfg.blogId,
        },
        status: "connected",
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "user_id,brand_id,channel" },
    );
    if (error) throw new Error(error.message);
    return { ok: true, url };
  });

export const saveMediumToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { brandId?: string; token: string }) => input)
  .handler(async ({ data, context }) => {
    const token = (data.token ?? "").trim();
    if (!token) throw new Error("Paste your Medium integration token");
    const { mediumUser } = await import("@/lib/channels/blog-sites.server");
    const me = await mediumUser(token);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const brandId = await resolveBrandId(context.userId, data.brandId);
    if (!brandId) throw new Error("Create your brand profile first.");
    const { encryptToken } = await import("@/lib/channels/crypto.server");
    const { error } = await supabaseAdmin.from("channel_connections").upsert(
      {
        user_id: context.userId,
        brand_id: brandId,
        channel: "Medium",
        account_id: me.id,
        account_name: `@${me.username}`,
        access_token: await encryptToken(token),
        refresh_token: "",
        scopes: "",
        meta: {},
        status: "connected",
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "user_id,brand_id,channel" },
    );
    if (error) throw new Error(error.message);
    return { ok: true, name: me.username };
  });

export const publishContentItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { itemId: string; channels: string[]; repost?: boolean }) => {
    if (!input?.itemId) throw new Error("Content item is required");
    const channels = (input.channels ?? []).slice(0, 12);
    if (channels.length === 0) throw new Error("Select at least one channel");
    return { itemId: input.itemId, channels, repost: input.repost === true };
  })
  .handler(async ({ data, context }) => {
    // Manual "Post now" rules: Autopost must be OFF, the card must be reviewed, and it must be
    // dated today (IST) or earlier. Later days' cards go out on their own day.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { istNow } = await import("@/lib/channels/publish-queue.server");
    const [{ data: row }, { data: prof }] = await Promise.all([
      supabaseAdmin
        .from("content_items")
        .select("scheduled_date, reviewed_at, status")
        .eq("id", data.itemId)
        .eq("user_id", context.userId)
        .maybeSingle(),
      supabaseAdmin.from("profiles").select("autopost_enabled, email").eq("id", context.userId).maybeSingle(),
    ]);
    // The root (owner) account may post any card at any time: any date, reviewed or not,
    // with Autopost on or off.
    const { isRootEmail } = await import("@/lib/root-email");
    const { data: rootRole } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .eq("role", "root")
      .maybeSingle();
    const isRoot = Boolean(rootRole) || isRootEmail((prof as { email?: string } | null)?.email);
    const item = row as { scheduled_date: string; reviewed_at: string | null; status: string } | null;
    if (!item) throw new Error("Content not found");
    // The Admin Portal Autopost switch overrides the account's own, so when admin has it OFF
    // the account is not on Autopost, whatever its own switch says.
    const { getAutomationSetting } = await import("@/lib/app-settings.server");
    const adminAutopost = await getAutomationSetting(supabaseAdmin as never, "autopost_enabled");
    if (
      !isRoot &&
      adminAutopost !== false &&
      (prof as { autopost_enabled?: boolean } | null)?.autopost_enabled === true
    ) {
      throw new Error("Autopost is ON: content is posted automatically at your chosen time.");
    }
    if (item.status === "failed") {
      throw new Error("This card failed to generate, so there is nothing to post. Delete it and generate again.");
    }
    // A card that already went out can be reposted at any time; the review and date rules
    // only gate its first posting.
    const isRepost = item.status === "posted" && data.repost;
    if (!isRepost && !isRoot) {
      if (!item.reviewed_at) throw new Error("Finish the review before posting this card.");
      if (item.scheduled_date > istNow(new Date()).today) {
        throw new Error("This card is scheduled for a later day. You can post it on its own day.");
      }
    }

    const { publishItemToChannels } = await import("@/lib/channels/publish.server");
    return publishItemToChannels(context.userId, data.itemId, data.channels, { repost: isRepost });
  });

export const publishAllContent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { brandId?: string } | undefined) => input ?? {})
  .handler(async ({ data, context }) => {
    const { getGenerationEntitlement } = await import("@/lib/generation-entitlements");
    await getGenerationEntitlement(context.supabase, context.userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { CHANNELS_BY_TYPE } = await import("@/lib/content.server");
    const { loadBrand } = await import("@/lib/brand.server");

    const brand = await loadBrand(supabaseAdmin, context.userId, data.brandId);
    if (!brand) throw new Error("Create your brand profile first.");
    // Only text blogs are posted for now — infographic/video posting is on
    // hold while we validate the blog pipeline end-to-end.
    const today = new Date().toISOString().slice(0, 10);
    const { data: items, error: itemsError } = await supabaseAdmin
      .from("content_items")
      .select("id, scheduled_date")
      .eq("user_id", context.userId)
      .eq("brand_id", brand.id)
      .eq("type", "blog")
      .eq("enabled", true)
      .neq("status", "posted")
      .lte("scheduled_date", today)
      .order("scheduled_date", { ascending: true });
    if (itemsError) throw new Error(itemsError.message);

    const pending = (items ?? []) as Array<{ id: string; scheduled_date: string }>;
    if (pending.length === 0) {
      return { posted: 0, itemResults: [] as Array<{ itemId: string; results: PublishResult[] }> };
    }

    const { data: connectionsRaw } = await supabaseAdmin
      .from("channel_connections")
      .select("channel, status")
      .eq("user_id", context.userId)
      .eq("brand_id", brand.id)
      .eq("status", "connected");
    const connections = new Set(
      (connectionsRaw ?? []).map((c) => (c as unknown as { channel: string }).channel),
    );

    const handles = (brand?.social_handles as Record<string, string> | null) ?? {};
    const hasManualHandle = (channel: string) => Boolean((handles[channel] ?? "").trim());

    const blogChannels = CHANNELS_BY_TYPE["blog"] ?? [];
    const targets = blogChannels.filter((channel) =>
      channel === "Quora" || channel === "Medium"
        ? hasManualHandle(channel)
        : connections.has(channel),
    );

    if (targets.length === 0) {
      throw new Error(
        "No connected channels for blogs yet — connect LinkedIn or your Website in Brand Profile first.",
      );
    }

    const { publishItemToChannels } = await import("@/lib/channels/publish.server");
    const itemResults: Array<{ itemId: string; results: PublishResult[] }> = [];
    let posted = 0;
    for (const item of pending) {
      const { results } = await publishItemToChannels(context.userId, item.id, targets);
      itemResults.push({ itemId: item.id, results });
      if (results.some((r) => r.ok)) posted += 1;
    }

    return { posted, itemResults };
  });




/** "Sync now" on the Analytics page: pull the latest numbers for this user's posts. */
export const syncMyMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncPostMetrics } = await import("@/lib/channels/metrics.server");
    return syncPostMetrics(supabaseAdmin as never, context.userId);
  });
