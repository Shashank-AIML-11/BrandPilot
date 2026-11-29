import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PRIVACY_URL, TERMS_CONSENT_TEXT, TERMS_URL, TERMS_VERSION } from "@/lib/terms";

/**
 * Stores a permanent record that this user accepted the Terms and Privacy Policy: who, when,
 * which version, the exact sentence they ticked, how they signed in, IP address and browser.
 * Written on the server so the IP and the version cannot be faked from the browser. A second
 * acceptance of the same version is ignored, so the first record is never overwritten.
 */
export const recordTermsConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        method: z.enum(["email_signup", "email_signin", "google", "apple", "in_app"]),
        tickedAt: z.string().max(40).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const forwarded = getRequestHeader("x-forwarded-for");
    const ip = (forwarded ? forwarded.split(",")[0]?.trim() : "") || getRequestHeader("x-real-ip") || null;
    const userAgent = (getRequestHeader("user-agent") ?? "").slice(0, 300) || null;

    const { data: user } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const ticked = data.tickedAt && !Number.isNaN(Date.parse(data.tickedAt)) ? new Date(data.tickedAt).toISOString() : null;

    const { error } = await supabaseAdmin.from("terms_consents" as never).insert({
      user_id: context.userId,
      email: user?.user?.email ?? null,
      terms_version: TERMS_VERSION,
      terms_url: TERMS_URL,
      privacy_url: PRIVACY_URL,
      consent_text: TERMS_CONSENT_TEXT,
      method: data.method,
      ticked_at: ticked,
      ip_address: ip,
      user_agent: userAgent,
    } as never);
    // 23505 = already accepted this version: keep the first record
    if (error && (error as { code?: string }).code !== "23505") throw new Error(error.message);
    return { ok: true as const };
  });
