/**
 * Natural Indian voice-over through Sarvam Bulbul (text-to-speech).
 *   SARVAM_API_KEY    required; without it the old Shotstack voice is used
 *   VOICE_PROVIDER    "sarvam" (default when the key exists) | "shotstack" to switch back at any time
 *   SARVAM_MODEL      default bulbul:v3
 *   SARVAM_SPEAKER    default shubh (a male voice); e.g. priya, roopa for female voices
 *   SARVAM_PACE       default 1 (0.5 to 2); a little under 1 sounds calmer
 *   SARVAM_ENGLISH    "on" also uses Sarvam (Indian English) for English reels
 * Any failure returns null so the caller falls back to the Shotstack voice and the reel is never lost.
 */
const ENDPOINT = "https://api.sarvam.ai/text-to-speech";

export function sarvamEnabled(lang: "hi" | "en"): boolean {
  if (!process.env["SARVAM_API_KEY"]?.trim()) return false;
  if ((process.env["VOICE_PROVIDER"] ?? "").trim().toLowerCase() === "shotstack") return false;
  return lang === "hi" || (process.env["SARVAM_ENGLISH"] ?? "").trim().toLowerCase() === "on";
}

/** Spoken-text tidy-up: no markdown, no emoji, no stray symbols the voice would read out. */
export function speakable(text: string): string {
  return text
    .replace(/[*_#`>~]+/g, " ")
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2400);
}

export async function sarvamSpeech(text: string, lang: "hi" | "en"): Promise<Uint8Array | null> {
  const key = process.env["SARVAM_API_KEY"]?.trim();
  const say = speakable(text);
  if (!key || !say) return null;
  const pace = Math.min(2, Math.max(0.5, Number(process.env["SARVAM_PACE"]) || 1));
  const base = {
    text: say,
    model: process.env["SARVAM_MODEL"]?.trim() || "bulbul:v3",
    speaker: process.env["SARVAM_SPEAKER"]?.trim() || "shubh",
    pace,
    speech_sample_rate: 24000,
    output_audio_codec: "mp3",
  };
  const code = lang === "hi" ? "hi-IN" : "en-IN";
  // The docs use both field names for the language; try the older one first, then the newer one.
  for (const field of ["target_language_code", "language_code"] as const) {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "api-subscription-key": key, "content-type": "application/json" },
        body: JSON.stringify({ ...base, [field]: code }),
        signal: AbortSignal.timeout(25_000),
      });
      if (res.status === 400 || res.status === 422) {
        console.error(`[sarvam] ${field} rejected [${res.status}]: ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      if (!res.ok) {
        console.error(`[sarvam] text-to-speech failed [${res.status}]: ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const json = (await res.json()) as { audios?: string[] };
      const b64 = (json.audios ?? []).join("");
      if (!b64) return null;
      return new Uint8Array(Buffer.from(b64, "base64"));
    } catch (error) {
      console.error("[sarvam] request error", error);
      return null;
    }
  }
  return null;
}
