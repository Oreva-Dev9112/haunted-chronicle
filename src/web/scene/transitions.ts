import type { VillageViewModel } from "@core/view";

/**
 * Pure: paths of Citizens that went from Sick to healthy between two Cursed views.
 * Returns nothing when either view is not the Cursed view, so the Cozy view never heals.
 * Citizens missing from either view (new or deleted files) are not heals.
 */
export function detectHeals(prev: VillageViewModel | null, curr: VillageViewModel | null): string[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed") return [];
  const wasSick = new Set(prev.citizens.filter((c) => c.face === "sick").map((c) => c.path));
  if (wasSick.size === 0) return [];
  return curr.citizens.filter((c) => c.face !== "sick" && wasSick.has(c.path)).map((c) => c.path);
}

/** Heal animation length in seconds; the reduced-motion colour fade is slower and smoother. */
export const HEAL_SECONDS = 1.8;
export const HEAL_SECONDS_REDUCED = 2.4;

/** Pure: eased 0..1..0 envelope for the heal glow at `age` seconds (no flicker, one smooth bump). */
export function healEnvelope(age: number, duration: number): number {
  if (age <= 0 || age >= duration) return 0;
  const t = age / duration;
  return Math.sin(Math.PI * t) ** 2;
}
