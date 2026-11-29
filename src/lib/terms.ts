/**
 * The Terms of Service and Privacy Policy a user accepts. Change TERMS_VERSION whenever either
 * document changes in a way users must agree to again: everyone is then asked to accept once more,
 * and each acceptance is stored against the version they saw.
 */
export const TERMS_VERSION = "2026-11-29";
export const TERMS_URL = "https://loviza.click/terms-of-service.html";
export const PRIVACY_URL = "https://loviza.click/privacy-policy.html";
/** The exact sentence shown next to the tick box, stored with every acceptance. */
export const TERMS_CONSENT_TEXT = "I have read and agree to the Terms of Service and Privacy Policy.";

export type TermsMethod = "email_signup" | "email_signin" | "google" | "apple" | "in_app";

const PENDING_KEY = "LOVIZA-terms-pending";

/** Remembered across the Google/Apple redirect and the email confirmation, where the page reloads. */
export function rememberTermsTick(method: TermsMethod) {
  try {
    window.localStorage.setItem(PENDING_KEY, JSON.stringify({ method, tickedAt: new Date().toISOString(), version: TERMS_VERSION }));
  } catch {
    /* private mode: the in-app acceptance step covers it */
  }
}

export function takeTermsTick(): { method: TermsMethod; tickedAt: string; version: string } | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    window.localStorage.removeItem(PENDING_KEY);
    const v = JSON.parse(raw) as { method?: string; tickedAt?: string; version?: string };
    if (!v.method || !v.tickedAt) return null;
    return { method: v.method as TermsMethod, tickedAt: v.tickedAt, version: v.version ?? TERMS_VERSION };
  } catch {
    return null;
  }
}
