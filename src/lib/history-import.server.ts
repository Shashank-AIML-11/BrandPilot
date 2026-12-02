/**
 * Imports a brand's last 90 days of posts and their results from the channels it has connected, so LOVIZA starts
 * with real history instead of from zero. Server-only. Each channel is independent and fails soft.
 *
 *   Facebook  Page posts, then per-post reactions / comments / shares / views
 *   Instagram media, then per-post insights
 *   YouTube   uploads and their statistics (one batched call)
 *   X         own posts with public metrics (needs a paid X API tier, like posting)
 *   LinkedIn  NOT possible: LOVIZA's LinkedIn login can post but is not allowed to read past posts
 *   TikTok / Pinterest: not imported yet
 *
 * A run measures at most MAX_MEASURE posts per channel, so a big history is finished over a few daily runs.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { liveConnection } from "@/lib/channels/oauth.server";
import { MEASURERS } from "@/lib/channels/metrics.server";
import { summariseHistory, type PastPost } from "@/lib/history-summary";

type Admin = SupabaseClient<any, any, any>;
const GRAPH = "https://graph.facebook.com/v21.0";
const DAYS = 90;
const MAX_POSTS = 120;
const MAX_MEASURE = 40;

export const IMPORTABLE = ["Facebook", "Instagram", "YouTube", "X"] as const;

interface Found {
  external_id: string;
  posted_at: string;
  text_excerpt: string | null;
  media_type: string | null;
  permalink: string | null;
  metrics?: { impressions: number; clicks: number; engagements: number; raw: Record<string, unknown> };
}

async function get(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, { headers });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}
const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

async function pageThrough(first: string, pick: (j: any) => Found[], stopBefore: number, headers: Record<string, string> = {}): Promise<Found[]> {
  const out: Found[] = [];
  let url: string | null = first;
  for (let i = 0; i < 6 && url && out.length < MAX_POSTS; i += 1) {
    const j = await get(url, headers);
    const batch = pick(j);
    out.push(...batch.filter((p) => Date.parse(p.posted_at) >= stopBefore));
    const oldest = batch.length ? Math.min(...batch.map((p) => Date.parse(p.posted_at))) : 0;
    url = j.paging?.next && oldest >= stopBefore ? String(j.paging.next) : null;
  }
  return out;
}

async function listFacebook(conn: { accessToken: string; accountId: string; meta: Record<string, unknown> }, since: number): Promise<Found[]> {
  const pageId = (conn.meta["pageId"] as string) || conn.accountId;
  const url = `${GRAPH}/${pageId}/posts?fields=id,message,created_time,permalink_url,attachments%7Bmedia_type%7D&since=${Math.floor(since / 1000)}&limit=50&access_token=${encodeURIComponent(conn.accessToken)}`;
  return pageThrough(url, (j) => (j.data ?? []).map((p: any) => ({
    external_id: String(p.id), posted_at: String(p.created_time), text_excerpt: p.message ? String(p.message).slice(0, 280) : null,
    media_type: String(p.attachments?.data?.[0]?.media_type ?? "status"), permalink: p.permalink_url ?? null,
  })), since);
}

async function listInstagram(conn: { accessToken: string; accountId: string }, since: number): Promise<Found[]> {
  const url = `${GRAPH}/${conn.accountId}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp&limit=50&access_token=${encodeURIComponent(conn.accessToken)}`;
  return pageThrough(url, (j) => (j.data ?? []).map((p: any) => ({
    external_id: String(p.id), posted_at: String(p.timestamp), text_excerpt: p.caption ? String(p.caption).slice(0, 280) : null,
    media_type: String(p.media_product_type === "REELS" ? "REEL" : p.media_type ?? "IMAGE"), permalink: p.permalink ?? null,
  })), since);
}

async function listYouTube(conn: { accessToken: string }, since: number): Promise<Found[]> {
  const h = { authorization: `Bearer ${conn.accessToken}` };
  const ch = await get("https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true", h);
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return [];
  const items: Found[] = [];
  let token = "";
  for (let i = 0; i < 3 && items.length < MAX_POSTS; i += 1) {
    const j = await get(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${uploads}${token}`, h);
    for (const it of j.items ?? []) {
      const at = Date.parse(it.contentDetails?.videoPublishedAt ?? it.snippet?.publishedAt ?? "");
      if (!Number.isFinite(at) || at < since) continue;
      items.push({ external_id: String(it.contentDetails?.videoId), posted_at: new Date(at).toISOString(), text_excerpt: String(it.snippet?.title ?? "").slice(0, 280) || null, media_type: "VIDEO", permalink: `https://www.youtube.com/watch?v=${it.contentDetails?.videoId}` });
    }
    if (!j.nextPageToken) break;
    token = `&pageToken=${j.nextPageToken}`;
  }
  for (let i = 0; i < items.length; i += 50) {
    const ids = items.slice(i, i + 50).map((x) => x.external_id).join(",");
    const v = await get(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids}`, h);
    for (const row of v.items ?? []) {
      const f = items.find((x) => x.external_id === row.id);
      const s = row.statistics ?? {};
      if (f) f.metrics = { impressions: num(s.viewCount), clicks: 0, engagements: num(s.likeCount) + num(s.commentCount), raw: s };
    }
  }
  return items;
}

async function listX(conn: { accessToken: string; accountId: string }, since: number): Promise<Found[]> {
  const j = await get(`https://api.x.com/2/users/${conn.accountId}/tweets?max_results=100&exclude=retweets,replies&start_time=${new Date(since).toISOString()}&tweet.fields=created_at,public_metrics`, { authorization: `Bearer ${conn.accessToken}` });
  return (j.data ?? []).map((t: any) => {
    const m = t.public_metrics ?? {};
    return { external_id: String(t.id), posted_at: String(t.created_at), text_excerpt: String(t.text ?? "").slice(0, 280), media_type: "TWEET", permalink: null,
      metrics: { impressions: num(m.impression_count), clicks: num(m.url_link_clicks), engagements: num(m.like_count) + num(m.reply_count) + num(m.retweet_count) + num(m.quote_count) + num(m.bookmark_count), raw: m } } as Found;
  });
}

async function setStatus(admin: Admin, userId: string, brandId: string, channel: string, status: string, posts: number, note: string | null) {
  await admin.from("history_imports").upsert({ brand_id: brandId, user_id: userId, channel, status, posts, note, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: "brand_id,channel" });
}

/** Imports (or tops up) one brand. Returns how many posts were stored per channel. */
export async function importHistory(admin: Admin, userId: string, brandId: string, opts: { days?: number } = {}): Promise<Record<string, { posts: number; note?: string }>> {
  const since = Date.now() - (opts.days ?? DAYS) * 86_400_000;
  const result: Record<string, { posts: number; note?: string }> = {};
  for (const channel of IMPORTABLE) {
    try {
      const conn = await liveConnection(admin as never, userId, channel, brandId);
      if (!conn) continue;
      if (conn.expired) { await setStatus(admin, userId, brandId, channel, "needs_reconnect", 0, "login expired: reconnect the channel"); result[channel] = { posts: 0, note: "reconnect needed" }; continue; }
      const found = channel === "Facebook" ? await listFacebook(conn, since) : channel === "Instagram" ? await listInstagram(conn, since) : channel === "YouTube" ? await listYouTube(conn, since) : await listX(conn, since);
      // what is already stored and measured needs no new platform call
      const { data: have } = await admin.from("imported_posts").select("external_id, measured_at").eq("brand_id", brandId).eq("channel", channel);
      const done = new Set(((have ?? []) as Array<{ external_id: string; measured_at: string | null }>).filter((r) => r.measured_at).map((r) => r.external_id));
      // LOVIZA's own posts are measured by the normal metrics job; skip them here
      const { data: ours } = await admin.from("publish_log").select("external_id").eq("user_id", userId).eq("channel", channel).eq("status", "posted");
      const own = new Set(((ours ?? []) as Array<{ external_id: string | null }>).map((r) => String(r.external_id ?? "")));
      let measuredNow = 0;
      for (const f of found.filter((x) => !own.has(x.external_id))) {
        if (!f.metrics && !done.has(f.external_id) && measuredNow < MAX_MEASURE && MEASURERS[channel]) {
          try { const m = await MEASURERS[channel]!(conn, f.external_id); f.metrics = m; measuredNow += 1; } catch { /* not measurable: stored without numbers */ }
        }
        await admin.from("imported_posts").upsert({
          brand_id: brandId, user_id: userId, channel, external_id: f.external_id, posted_at: f.posted_at, text_excerpt: f.text_excerpt, media_type: f.media_type, permalink: f.permalink,
          ...(f.metrics ? { impressions: f.metrics.impressions, clicks: f.metrics.clicks, engagements: f.metrics.engagements, measured_at: new Date().toISOString(), raw: f.metrics.raw } : {}),
        }, { onConflict: "brand_id,channel,external_id" });
      }
      const count = found.filter((x) => !own.has(x.external_id)).length;
      await setStatus(admin, userId, brandId, channel, "done", count, null);
      result[channel] = { posts: count };
    } catch (error) {
      const note = error instanceof Error ? error.message.slice(0, 200) : "failed";
      await setStatus(admin, userId, brandId, channel, "failed", 0, note).catch(() => undefined);
      result[channel] = { posts: 0, note };
    }
  }
  return result;
}

/** Imports once for a brand that has never been imported (a connected channel with no status row yet). */
export async function importIfNeeded(admin: Admin, userId: string, brandId: string): Promise<void> {
  const { data } = await admin.from("history_imports").select("channel").eq("brand_id", brandId).limit(1);
  if ((data ?? []).length) return;
  const { data: conns } = await admin.from("channel_connections").select("channel").eq("brand_id", brandId).in("channel", [...IMPORTABLE]).limit(1);
  if (!(conns ?? []).length) return;
  await importHistory(admin, userId, brandId);
}

export async function pastPosts(admin: Admin, brandId: string): Promise<PastPost[]> {
  const { data } = await admin.from("imported_posts").select("channel, posted_at, text_excerpt, media_type, impressions, engagements").eq("brand_id", brandId).order("posted_at", { ascending: false }).limit(400);
  return (data ?? []) as PastPost[];
}

export async function historyDigest(admin: Admin, brandId: string): Promise<{ text: string; total: number }> {
  const s = summariseHistory(await pastPosts(admin, brandId));
  return { total: s.total, text: s.lines.length ? `\nPOSTED BEFORE LOVIZA (real results from the brand's own channels, last 90 days):\n${s.lines.map((l) => `- ${l}`).join("\n")}\n` : "" };
}
