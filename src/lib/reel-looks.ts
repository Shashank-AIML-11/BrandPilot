/** Reel looks. Pure (no server imports), so the playbook and the renderer can both use it. */
export type Look = "light" | "ink" | "bold" | "sunset" | "cream" | "mint" | "mono";
export const LOOKS: Look[] = ["light", "ink", "bold", "sunset", "cream", "mint", "mono"];
/** Neutral looks that do not depend on the brand colours. Every brand may use them, so one brand's reels do not all look alike. */
export const NEUTRAL_LOOKS: Look[] = ["cream", "mint", "mono", "light"];

/** Picks a look from any text (the item id). The same item always gets the same look; different items spread across `allowed`. */
export function pickLook(seed: string, allowed: readonly string[] = LOOKS): Look {
  const pool = LOOKS.filter((l) => allowed.includes(l));
  const list = pool.length ? pool : LOOKS;
  let n = 0;
  for (const ch of seed) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return list[n % list.length]!;
}
