// Pure shared wind: one gust pattern for chimney smoke, ghost wisps, the castle flag and tree sway.
// Driven only by the time passed in, so every effect that asks for the same time and place gets the
// same value in a frame. No three or React imports.

/** Cozy (day) or cursed (night) weather: cursed gusts come a little more often and a little stronger. */
export type WindMood = "cozy" | "cursed";

export interface Wind {
  /** Unit direction the wind blows toward, on the ground plane. Constant for every effect. */
  dirX: number;
  dirZ: number;
  /** Share of each effect's full drift, lean or wave: WIND_MIN..WIND_CEILING[mood], 0 under reduced motion. */
  strength: number;
}

const DIR_LEN = Math.hypot(1, 0.6);
/** The base direction (1, 0.6) normalised: the direction the tree sway already used. */
export const WIND_DIR_X = 1 / DIR_LEN;
export const WIND_DIR_Z = 0.6 / DIR_LEN;
/** Calmest strength. Effects never go stronger than their earlier fixed values (strength 1). */
export const WIND_MIN = 0.6;
export const WIND_CEILING: Readonly<Record<WindMood, number>> = { cozy: 0.85, cursed: 1 };
/** Angular rate (rad/s) of the gust carrier: cursed gusts come about twice as often. */
export const GUST_RATE: Readonly<Record<WindMood, number>> = { cozy: 0.22, cursed: 0.42 };
/** World units per second a gust front travels downwind across the island. */
export const GUST_SPEED = 3.5;

export const newWind = (): Wind => ({ dirX: WIND_DIR_X, dirZ: WIND_DIR_Z, strength: WIND_MIN });
/** The earlier fixed look (full strength); default for helpers called without a wind. */
export const FULL_WIND: Readonly<Wind> = { dirX: WIND_DIR_X, dirZ: WIND_DIR_Z, strength: 1 };

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** Gust level in [0, 1] at `tS` seconds: a slow swell of low-frequency sines plus occasional short gusts. */
export function gust(tS: number, mood: WindMood): number {
  const swell = 0.5 + 0.3 * Math.sin(tS * 0.21) + 0.2 * Math.sin(tS * 0.53 + 1.7);
  const r = GUST_RATE[mood];
  const carrier = Math.sin(tS * r + 0.8 * Math.sin(tS * r * 0.37 + 0.5));
  const burst = carrier > 0 ? carrier ** 6 : 0;
  return clamp01(0.45 * swell + 0.55 * burst);
}

/**
 * Wind at time `tMs` and ground point (x, z). The gust is delayed by the distance along the wind
 * direction, so a gust visibly travels across the island. Zero strength under reduced motion.
 * Writes into `out` so per-frame callers do not allocate.
 */
export function windAt(tMs: number, x: number, z: number, mood: WindMood, reducedMotion = false, out: Wind = newWind()): Wind {
  out.dirX = WIND_DIR_X;
  out.dirZ = WIND_DIR_Z;
  if (reducedMotion) {
    out.strength = 0;
    return out;
  }
  const along = x * WIND_DIR_X + z * WIND_DIR_Z;
  const tS = tMs / 1000 - along / GUST_SPEED;
  out.strength = WIND_MIN + (WIND_CEILING[mood] - WIND_MIN) * gust(tS, mood);
  return out;
}

/** Mood for a view's ambience: the night (cursed) view gets the stormier gusts. */
export const windMood = (ambience: "day" | "night"): WindMood => (ambience === "night" ? "cursed" : "cozy");
