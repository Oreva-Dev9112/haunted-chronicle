// Bats and crows startled by lightning (task 23.27). Pure: no three, React or clock.
//
// "Nearby" rule (the numbers are in units of the island's world radius R = 2 * islandRadius, the one the strike director uses):
// - the bats of the castle tower burst when a strike lands within BAT_STRIKE_RANGE * R of the castle. Every strike the storm
//   makes qualifies (random strikes land at 1.1-1.6 R, strikes for sick houses on the island), so in practice the bats
//   burst at every strike; the rule keeps a far-off strike from doing it;
// - a crow on a fence burst when the strike lands within CROW_STRIKE_RANGE * R of its perch: the crows nearest the bolt fly,
//   the ones on the other side of the island stay on their fences.
// Under reduced motion nothing flies: they stay put (callers pass `reduced`; the budget has no bats and crows then, too).
import { hash01 } from "./lifeMath";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

export const BAT_STRIKE_RANGE = 1.8;
export const CROW_STRIKE_RANGE = 0.55;
/** Floor for R, so a tiny island still has a sensible range. */
const MIN_WORLD_RADIUS = 4;

/** True when a strike at (sx, sz) is near enough to the castle (cx, cz) to scatter the bats. */
export const batsStartled = (sx: number, sz: number, cx: number, cz: number, worldRadius: number): boolean =>
  Math.hypot(sx - cx, sz - cz) <= BAT_STRIKE_RANGE * Math.max(worldRadius, MIN_WORLD_RADIUS);
/** True when a strike at (sx, sz) is near enough to a perch at (px, pz) to scatter its crow. */
export const crowStartled = (px: number, pz: number, sx: number, sz: number, worldRadius: number): boolean =>
  Math.hypot(sx - px, sz - pz) <= CROW_STRIKE_RANGE * Math.max(worldRadius, MIN_WORLD_RADIUS);

// ---- The bat burst ---------------------------------------------------------------------------------------------

/** The flock leaves the tower orbit this fast, stays scattered a moment, then circles back. Total BAT_BURST_MS. */
export const BAT_BURST_OUT_MS = 350;
export const BAT_BURST_HOLD_MS = 1200;
export const BAT_BURST_RETURN_MS = 3200;
export const BAT_BURST_MS = BAT_BURST_OUT_MS + BAT_BURST_HOLD_MS + BAT_BURST_RETURN_MS;
/** How far (world units) a bat gets from its orbit point at full burst, at most, and how high it climbs. */
export const BAT_BURST_RANGE = 9;
export const BAT_BURST_RISE = 3.5;

/** How scattered the flock is `ageMs` after a strike: 0 (in its orbit), up to 1 within BAT_BURST_OUT_MS, held, then back to 0. Reduced motion: always 0. */
export function batBurstAmount(ageMs: number, reduced: boolean): number {
  if (reduced || !(ageMs >= 0) || ageMs >= BAT_BURST_MS) return 0;
  if (ageMs < BAT_BURST_OUT_MS) return 1 - (1 - ageMs / BAT_BURST_OUT_MS) ** 3;
  if (ageMs < BAT_BURST_OUT_MS + BAT_BURST_HOLD_MS) return 1;
  return 1 - smooth((ageMs - BAT_BURST_OUT_MS - BAT_BURST_HOLD_MS) / BAT_BURST_RETURN_MS);
}

export interface Offset {
  x: number;
  y: number;
  z: number;
}
export const newOffset = (): Offset => ({ x: 0, y: 0, z: 0 });
/** Where bat `index` is pushed (outward from the tower, and up) at a burst `amount` 0..1. Writes into `out`. Deterministic. */
export function batBurstOffset(index: number, amount: number, out: Offset): Offset {
  const a = hash01(index, 901) * Math.PI * 2;
  const reach = (0.55 + 0.45 * hash01(index, 902)) * BAT_BURST_RANGE * amount;
  out.x = Math.cos(a) * reach;
  out.z = Math.sin(a) * reach;
  out.y = (0.4 + 0.6 * hash01(index, 903)) * BAT_BURST_RISE * amount;
  return out;
}
