// The first seconds of the curse (task 23.27). Pure: no three, React or clock; callers pass the time since the JINX swap in.
//
//   0 .. 3 s     fog rolls in from the island's edges toward the middle (`jinxFogRoll`, `puffRollScale`)
//   ~3.2-3.5 s   the first thunder (the first strike of the storm, weather.FIRST_STRIKE_*)
//   after that   the rain rises from nothing to its level over JINX_RAIN_RAMP_MS (`jinxRainGate`)
//
// Only the real JINX (the Reveal swap at the first sign of work) has an intro. A page loaded on a village that is already
// cursed, a Cozy/Cursed Preview switch and reduced motion pass `null` as the time: the fog and the rain are at full at once.
import { STORM_SEED, strikeTimeMs } from "./weather";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** The fog rolls in over this long. */
export const JINX_FOG_ROLL_MS = 3000;
/** The rain rises to its level over this long, starting at the first thunder. */
export const JINX_RAIN_RAMP_MS = 2500;
/** The first strike of the storm (ms after the JINX swap): the first thunder. */
export const jinxFirstThunderMs = (): number => strikeTimeMs(STORM_SEED, 0);
/** After this long the intro is over (the fog is out, the rain is at full): the store forgets it. */
export const JINX_INTRO_MS = 6500;

/** Fog roll 0..1 `tSinceJinxMs` after the swap: 0 before, a smooth rise to 1 at JINX_FOG_ROLL_MS. `null` (no intro): 1. Monotonic. */
export function jinxFogRoll(tSinceJinxMs: number | null): number {
  if (tSinceJinxMs === null) return 1;
  return smooth(tSinceJinxMs / JINX_FOG_ROLL_MS);
}

/** Largest radius (island radius = 1) at which a fog puff is placed (fogPuffs places them out to 1.05). */
export const FOG_EDGE_R01 = 1.05;
/** Width of the soft front of the fog (island radius = 1). */
export const FOG_FRONT_SOFT = 0.3;
/** The radius of the front at roll 0..1: beyond the edge at 0, inside the centre at 1. Decreasing in `roll`. */
export const fogFront = (roll: number): number => (FOG_EDGE_R01 + FOG_FRONT_SOFT) * (1 - clamp01(roll)) - FOG_FRONT_SOFT;
/**
 * Size share 0..1 of a fog puff at island radius `r01` for a fog roll: puffs on the rim grow first, the ones nearer the middle
 * later, so the fog comes from the edges inward. Exactly 1 for every puff once the roll is 1.
 */
export function puffRollScale(r01: number, roll: number): number {
  return smooth((r01 - fogFront(roll)) / FOG_FRONT_SOFT);
}

/** Rain share 0..1 `tSinceJinxMs` after the swap: 0 until the first thunder, then a smooth rise over JINX_RAIN_RAMP_MS. `null`: 1. */
export function jinxRainGate(tSinceJinxMs: number | null): number {
  if (tSinceJinxMs === null) return 1;
  return smooth((tSinceJinxMs - jinxFirstThunderMs()) / JINX_RAIN_RAMP_MS);
}
