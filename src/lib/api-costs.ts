/**
 * Estimated cost of each paid call, in USD. Public list prices (checked Dec 2026); override any rate with an
 * env var if your plan differs. These are ESTIMATES: the provider's own dashboard is the real bill.
 */
export type CostKind = "fal_image" | "fal_video" | "shotstack_render" | "heygen_render" | "llm_call" | "brand_scan" | "brand_read" | "pixabay_call" | "pexels_call" | "sarvam_tts" | "places_search";

export const PROVIDER: Record<CostKind, string> = {
  fal_image: "fal (images)",
  fal_video: "fal (video)",
  shotstack_render: "Shotstack",
  heygen_render: "HeyGen",
  llm_call: "Text AI",
  brand_scan: "Text AI",
  brand_read: "Text AI",
  pixabay_call: "Stock (free)",
  pexels_call: "Stock (free)",
  sarvam_tts: "Sarvam (voice)",
  places_search: "Google Places (leads)",
};

function num(env: string, fallback: number): number {
  const v = Number.parseFloat((process.env[env] ?? "").trim());
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

/** HeyGen API price per minute by engine. */
export function heygenPerMinute(engine?: string): number {
  const e = (engine ?? process.env["HEYGEN_AVATAR_ENGINE"] ?? "avatar_iv").trim().toLowerCase();
  if (e.includes("iii")) return num("HEYGEN_USD_PER_MIN", 0.6);
  return num("HEYGEN_USD_PER_MIN", 4.83);
}

/** Default size of one call when the exact amount was not recorded (older rows). */
export const DEFAULT_UNITS: Partial<Record<CostKind, number>> = {
  fal_image: 1, fal_video: 6, shotstack_render: 15, heygen_render: 15, llm_call: 1,
};

/** Estimated USD cost of `units` of a kind (images, seconds of video, tokens-as-cost for llm_call is stored directly). */
export function costOf(kind: string, units?: number | null): number {
  const u = units ?? DEFAULT_UNITS[kind as CostKind] ?? 1;
  switch (kind) {
    case "fal_image": return u * num("FAL_USD_PER_IMAGE", 0.04);
    case "fal_video": return u * num("FAL_USD_PER_VIDEO_SEC", /veo3\.1\/lite/.test(process.env["FAL_VIDEO_MODEL"] ?? "") ? 0.03 : 0.06);
    case "shotstack_render": return (u / 60) * num("SHOTSTACK_USD_PER_MIN", 0.2) + num("TTS_USD_PER_RENDER", 0.015);
    case "heygen_render": return (u / 60) * heygenPerMinute();
    // units = characters spoken; Bulbul v3 is Rs 30 per 10,000 characters, about USD 0.35
    case "sarvam_tts": return (u / 10_000) * num("SARVAM_USD_PER_10K_CHARS", 0.35);
    // units = search requests; Text Search with phone and website is about USD 0.035 each
    case "places_search": return u * num("PLACES_USD_PER_SEARCH", 0.035);
    case "llm_call": return u * num("LLM_USD_PER_CALL", 0.004);
    case "brand_scan": return u * num("LLM_USD_PER_CALL", 0.004);
    case "brand_read": return u * num("LLM_USD_PER_CALL", 0.004);
    default: return 0;
  }
}

/** Cost of an LLM call from its token counts. Default rates are for a small open model; set LLM_USD_PER_M_IN / _OUT to your model's. */
export function llmCost(tokensIn: number, tokensOut: number): number {
  return (tokensIn * num("LLM_USD_PER_M_IN", 0.1) + tokensOut * num("LLM_USD_PER_M_OUT", 0.5)) / 1_000_000;
}

export function periodStart(period: "week" | "month"): string {
  // Rolling windows in IST days: last 7 days, last 30 days.
  const days = period === "week" ? 7 : 30;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}
