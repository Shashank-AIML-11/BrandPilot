/**
 * Autopost (the header switch).
 *
 * ON means: manual review is off and generated content is posted automatically
 * (at the account's chosen slot, see AUTOPOST_SLOTS). It is ON only after the user has pressed
 * "Accept" on the notice, which is what saves profiles.autopost_enabled = true.
 * A missing or null value is OFF, the same rule the publishing queue applies.
 */
export function isAutopostOn(me: { profile?: unknown } | null | undefined): boolean {
  const profile = me?.profile as { autopost_enabled?: boolean | null } | null | undefined;
  return profile?.autopost_enabled === true;
}

export const AUTOPOST_CONSENT_TEXT =
  "Manual review is turned off. Generated Content will be posted Automatically without manual review.";

/** Posting slots (India time), four hours apart. A card is posted once, at its owner's slot. */
export const AUTOPOST_SLOTS = [
  { value: "00:00", label: "12:00 AM" },
  { value: "04:00", label: "4:00 AM" },
  { value: "08:00", label: "8:00 AM" },
  { value: "12:00", label: "12:00 PM" },
  { value: "16:00", label: "4:00 PM" },
  { value: "20:00", label: "8:00 PM" },
] as const;

export const DEFAULT_AUTOPOST_SLOT = "08:00";

export function isAutopostSlot(value: unknown): value is (typeof AUTOPOST_SLOTS)[number]["value"] {
  return AUTOPOST_SLOTS.some((s) => s.value === value);
}

/** The slot saved on the account, or the default when none (or an unknown value) is saved. */
export function autopostSlotOf(me: { profile?: unknown } | null | undefined): string {
  const slot = (me?.profile as { autopost_slot?: string | null } | null | undefined)?.autopost_slot;
  return isAutopostSlot(slot) ? slot : DEFAULT_AUTOPOST_SLOT;
}

/** "08:00" -> "8:00 AM IST" */
export function autopostSlotLabel(slot: string): string {
  const found = AUTOPOST_SLOTS.find((s) => s.value === slot) ?? AUTOPOST_SLOTS[2];
  return `${found.label} IST`;
}

export const AUTOPOST_SCHEDULE_NOTE =
  "All generated Content will be posted Automatically at your chosen time each day.";

/** Auto-Generate (sidebar switch): OFF unless the account turned it on. */
export function isAutoGenerateOn(me: { profile?: unknown } | null | undefined): boolean {
  const profile = me?.profile as { auto_generate_enabled?: boolean | null } | null | undefined;
  return profile?.auto_generate_enabled === true;
}
