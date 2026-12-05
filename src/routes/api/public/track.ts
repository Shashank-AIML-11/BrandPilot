import { createFileRoute } from "@tanstack/react-router";

/**
 * Visit beacon for loviza.click and app.loviza.click. Cookie-free: the browser sends a random visitor id, a session id,
 * the page and how long it was in view. No IP address is stored. The user agent is reduced to a browser and system name, and the place is the coarse location the host reports (country, city, rounded coordinates).
 * Public by design; it only ever writes anonymous rows into site_visits.
 */
const ALLOWED_ORIGINS = new Set([
  "https://loviza.click",
  "https://www.loviza.click",
  "https://app.loviza.click",
  "https://test.app.loviza.click",
]);

function cors(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://loviza.click",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function agentInfo(ua: string): { browser: string; os: string } {
  const browser = /edg\//i.test(ua) ? "Edge" : /opr\/|opera/i.test(ua) ? "Opera" : /samsungbrowser/i.test(ua) ? "Samsung Internet" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "Other";
  const os = /android/i.test(ua) ? "Android" : /iphone|ipad|ios/i.test(ua) ? "iOS" : /windows/i.test(ua) ? "Windows" : /mac os|macintosh/i.test(ua) ? "macOS" : /linux|cros/i.test(ua) ? "Linux" : "Other";
  return { browser, os };
}

/** Coarse place from the hosting provider's headers. Latitude and longitude are rounded to one decimal (about 11 km). */
function geoOf(request: Request) {
  const h = request.headers;
  const dec = (v: string | null) => { try { return v ? decodeURIComponent(v).slice(0, 80) : null; } catch { return null; } };
  const num = (v: string | null) => { const n = v ? Number(v) : NaN; return Number.isFinite(n) ? Math.round(n * 10) / 10 : null; };
  const country = (h.get("x-vercel-ip-country") ?? "").toUpperCase();
  return {
    country: /^[A-Z]{2}$/.test(country) ? country : null,
    region: dec(h.get("x-vercel-ip-country-region")),
    city: dec(h.get("x-vercel-ip-city")),
    lat: num(h.get("x-vercel-ip-latitude")),
    lon: num(h.get("x-vercel-ip-longitude")),
  };
}

const ID = /^[A-Za-z0-9-]{8,64}$/;
const cut = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

async function handle(request: Request) {
  const headers = cors(request);
  const { rateLimited } = await import("@/lib/rate-limit.server");
  if (rateLimited(request, "track", 240)) return new Response(null, { status: 429, headers });
  try {
    const { isBotAgent } = await import("@/lib/tracked-links");
    if (isBotAgent(request.headers.get("user-agent"))) return new Response(null, { status: 204, headers });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return new Response(null, { status: 400, headers });

    const site = body["site"] === "app" ? "app" : body["site"] === "landing" ? "landing" : null;
    const id = cut(body["id"], 64);
    const vid = cut(body["vid"], 64);
    const sid = cut(body["sid"], 64);
    if (!site || !ID.test(id) || !ID.test(vid) || !ID.test(sid)) return new Response(null, { status: 400, headers });

    const seconds = Math.max(0, Math.min(4 * 60 * 60, Math.round(Number(body["seconds"]) || 0)));
    const path = cut(body["path"], 200).split("?")[0] || "/";
    let referrer = "";
    try {
      const r = cut(body["referrer"], 300);
      referrer = r ? new URL(r).hostname.replace(/^www\./, "") : "";
    } catch {
      referrer = "";
    }
    const device = ["mobile", "tablet", "desktop"].includes(String(body["device"])) ? String(body["device"]) : "desktop";

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
    const now = new Date().toISOString();
    if (body["type"] === "ping") {
      // Only ever raises the time; never creates a row.
      const { data: row } = await db.from("site_visits").select("seconds").eq("id", id).maybeSingle();
      if (row && seconds > ((row as { seconds: number }).seconds ?? 0)) {
        await db.from("site_visits").update({ seconds, last_seen_at: now }).eq("id", id);
      }
    } else {
      const { error } = await db
        .from("site_visits")
        .upsert({ id, site, visitor_id: vid, session_id: sid, path, referrer: referrer || null, device, ...geoOf(request), ...agentInfo(request.headers.get("user-agent") ?? ""), seconds: 0, started_at: now, last_seen_at: now }, { onConflict: "id", ignoreDuplicates: true });
      if (error) console.error("[track]", error.message);
    }
    return new Response(null, { status: 204, headers });
  } catch (e) {
    console.error("[track]", e);
    return new Response(null, { status: 204, headers });
  }
}

export const Route = createFileRoute("/api/public/track")({
  server: {
    handlers: {
      OPTIONS: ({ request }) => new Response(null, { status: 204, headers: cors(request) }),
      POST: ({ request }) => handle(request),
    },
  },
});
