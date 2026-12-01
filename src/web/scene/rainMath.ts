// Pure rain maths for the cursed night (task 23.17). No three, React, DOM or clock: callers pass the
// time and the view model in. Rain is driven only by the cursed view's sick Citizens, never by WorldState.
import type { VillageViewModel } from "@core/view";
import { easeDawn } from "../state/dawn";
import { hash01 } from "./lifeMath";
import type { Wind } from "./wind";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smoothstep = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

// ---- Strength -----------------------------------------------------------------------------

/**
 * Base drizzle of the cursed night (task 23.18): while the village is Cursed and not finished it always
 * rains at least this hard, even with no sick file. Sick files add on top, up to RAIN_CAP. The Cozy view
 * and the finished dawn never see it (rainTarget gates both).
 */
export const RAIN_FLOOR = 0.25;
/** Lightest sick-driven level (one sick file) before the floor is blended in, and the cap (a dozen sick files or a mostly sick village). */
export const RAIN_MIN = 0.12;
export const RAIN_CAP = 1;
/** This many sick files alone reach the cap. */
export const RAIN_FULL_SICK = 12;

/** The sick-driven rain alone (the 23.17 curve): 0 when none are sick, about 0.2 for one sick file in a big village, RAIN_CAP at RAIN_FULL_SICK. */
function sickRain(sickCount: number, fileCount: number): number {
  if (!(sickCount > 0)) return 0;
  const files = Math.max(1, fileCount, sickCount);
  const t = clamp01(sickCount / RAIN_FULL_SICK + sickCount / files);
  return Math.min(RAIN_CAP, RAIN_MIN + (RAIN_CAP - RAIN_MIN) * t);
}

/**
 * Rain strength 0..1 of the Cursed, not finished village from its number of sick Citizens and files:
 * `RAIN_FLOOR + (RAIN_CAP - RAIN_FLOOR) * sickRain`. This blend (not `max(floor, sickRain)`) keeps every extra
 * sick file visible: strictly rising until the cap, with the old anchors at about 0.40 (1 sick of 100), 0.52 (3)
 * and 0.71 (6), and exactly RAIN_CAP from RAIN_FULL_SICK sick files (or when most files are sick).
 * Monotonic in `sickCount` for a fixed `fileCount`. Callers apply the Cozy and finished gates (see rainTarget).
 */
export function rainStrength(sickCount: number, fileCount: number): number {
  return RAIN_FLOOR + (RAIN_CAP - RAIN_FLOOR) * sickRain(sickCount, fileCount);
}

/** Sick Citizens in a view. Only the cursed view counts: the Cozy view never carries the real state. */
export function sickCountOf(view: Pick<VillageViewModel, "mode" | "citizens"> | null | undefined): number {
  if (!view || view.mode !== "cursed") return 0;
  let n = 0;
  for (const c of view.citizens) if (c.face === "sick" || c.expression === "sick") n++;
  return n;
}

/**
 * Rain the view asks for: 0 in the Cozy view (whatever the real world holds, so the base drizzle never shows
 * there) and once the village is finished; otherwise rainStrength of the cursed view's sick count.
 * `override` (the localhost-only `?rain=` check flag, already clamped) replaces the strength in that same
 * cursed, not finished case and nowhere else.
 */
export function rainTarget(view: Pick<VillageViewModel, "mode" | "ambience" | "finished" | "citizens"> | null | undefined, override: number | null = null): number {
  if (!view || view.mode !== "cursed" || view.ambience !== "night" || view.finished) return 0;
  if (override !== null && Number.isFinite(override)) return clamp01(override);
  return rainStrength(sickCountOf(view), view.citizens.length);
}

/** Rain rises fast (a new sick file) and eases off slowly (a fix, or the dawn). Per second. */
export const RAIN_RISE_PER_S = 0.8;
export const RAIN_FALL_PER_S = 0.3;
/** Ease the shown rain level toward `target` by `dtMs`. Never overshoots. */
export function stepRain(current: number, target: number, dtMs: number): number {
  if (!(dtMs > 0)) return current;
  if (current < target) return Math.min(target, current + (RAIN_RISE_PER_S * dtMs) / 1000);
  return Math.max(target, current - (RAIN_FALL_PER_S * dtMs) / 1000);
}

/** The shown rain level fades out with the dawn: full at dawn 0, none at dawn 1. */
export const rainWithDawn = (level: number, dawn: number): number => level * (1 - easeDawn(dawn));

// ---- Wind-driven streaks -------------------------------------------------------------------

/** Horizontal travel per unit of fall at full wind. The streak slants by this much, downwind. */
export const RAIN_SLANT_MAX = 0.55;
/** Slant (horizontal per vertical) for a wind strength. Follows `windAt(...).strength` (0.6..1 by night). */
export const rainSlant = (windStrength: number): number => RAIN_SLANT_MAX * clamp01(windStrength);
/** Fall speed in world units per second at island scale 1. */
export const RAIN_FALL_SPEED = 17;

/** Drops drawn for a strength: heavier rain shows more of the budget. At least one while raining. */
export function activeDrops(strength: number, budgetDrops: number): number {
  if (!(strength > 0) || budgetDrops <= 0) return 0;
  return Math.min(budgetDrops, Math.max(1, Math.round(budgetDrops * (0.25 + 0.75 * clamp01(strength)))));
}
/** Splash rings drawn for a strength. */
export function activeSplashes(strength: number, budgetSplashes: number): number {
  if (!(strength > 0) || budgetSplashes <= 0) return 0;
  return Math.min(budgetSplashes, Math.max(1, Math.round(budgetSplashes * clamp01(strength))));
}

export interface DropBase {
  /** Start position on the ground plane (centred disc). */
  x: number;
  z: number;
  /** 0..1 where in its fall the drop is at time 0. */
  phase: number;
  /** 0.7..1.3 streak length factor. */
  len: number;
  /** 0.85..1.15 fall speed factor. */
  speed: number;
}

/** Fixed, deterministic positions for `count` drops over a disc of `radius`. Allocated once. */
export function dropBases(count: number, radius: number): DropBase[] {
  const out: DropBase[] = [];
  for (let i = 0; i < count; i++) {
    const r = radius * Math.sqrt(hash01(i, 1));
    const a = hash01(i, 2) * Math.PI * 2;
    out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, phase: hash01(i, 3), len: 0.7 + 0.6 * hash01(i, 4), speed: 0.85 + 0.3 * hash01(i, 5) });
  }
  return out;
}

export interface DropPose {
  x: number;
  y: number;
  z: number;
}
/**
 * Where a drop is `tS` seconds in. It falls from `height` to 0, then restarts, drifting downwind
 * (wind.dirX/dirZ, `slant` per unit of fall) so the streak path follows the wind. Writes into `out`.
 */
export function dropPose(b: DropBase, tS: number, height: number, fallSpeed: number, slant: number, wind: Pick<Wind, "dirX" | "dirZ">, out: DropPose): DropPose {
  const f = (b.phase + (tS * fallSpeed * b.speed) / Math.max(height, 1e-6)) % 1;
  const drift = slant * height * (f - 0.5);
  out.x = b.x + wind.dirX * drift;
  out.z = b.z + wind.dirZ * drift;
  out.y = height * (1 - f);
  return out;
}

// ---- Splash rings --------------------------------------------------------------------------

/** Task 23.19: life 0.7 -> 0.42 s (x0.6), max radius 0.3 -> 0.15 (half), start radius 0.04 -> 0.02, brightness 0.8 -> 0.32 (40%), fade (1-t)^1.6 -> (1-t)^2. */
export const SPLASH_PERIOD_S = 0.42;
export const SPLASH_MAX_RADIUS = 0.15;
export const SPLASH_MIN_RADIUS = 0.02;
/** Instance brightness of a ring at full fade (additive white). */
export const SPLASH_BRIGHTNESS = 0.32;
export interface SplashPose {
  x: number;
  z: number;
  /** Ring radius in world units at island scale 1. */
  radius: number;
  /** 0..1 brightness; 0 right at the end of its life. */
  fade: number;
}
/** Splash slot `j` at `tS` seconds: a ring expanding and fading, re-rolled at a new spot each cycle. Writes into `out`. */
export function splashPose(j: number, tS: number, areaRadius: number, out: SplashPose): SplashPose {
  const u = hash01(j, 11) + tS / SPLASH_PERIOD_S;
  const cycle = Math.floor(u);
  const age = u - cycle;
  const r = areaRadius * Math.sqrt(hash01(j * 7919 + cycle, 12));
  const a = hash01(j * 7919 + cycle, 13) * Math.PI * 2;
  out.x = Math.cos(a) * r;
  out.z = Math.sin(a) * r;
  out.radius = SPLASH_MIN_RADIUS + SPLASH_MAX_RADIUS * age;
  out.fade = (1 - age) ** 2;
  return out;
}

// ---- Wet look ------------------------------------------------------------------------------

/** Wetness 0..1 from the shown rain level: fully wet from the base drizzle (RAIN_FLOOR) up, so the wet look comes on with any rain. */
export const wetness = (rainLevel: number): number => smoothstep(rainLevel / RAIN_FLOOR);
export const DRY_ROUGHNESS = 1;
/** Paths and roofs lose roughness (slightly glossy) and darken a little when wet. */
export const WET_PATH_ROUGHNESS = 0.38;
export const WET_PATH_DARKEN = 0.72;
export const WET_ROOF_ROUGHNESS = 0.28;
export const WET_ROOF_DARKEN = 0.86;
export const lerpTo = (a: number, b: number, t: number): number => a + (b - a) * clamp01(t);

// ---- Clouds part for the dawn --------------------------------------------------------------

/** Dark cloud lanes open up (spread sideways, shrink) as the dawn rises; exactly neutral at dawn 0. */
export function cloudParting(dawn: number): { spread: number; shrink: number } {
  const e = easeDawn(dawn);
  return { spread: 1 + 1.3 * e, shrink: 1 - 0.45 * e };
}

// ---- Thin streaks and near-camera fade (task 23.19) ----------------------------------------
// The rain vertex shader (Rain.tsx) uses exactly these formulas and constants.

/** On-screen streak width limits in CSS pixels: never wider than MAX, never thinner than MIN. */
export const STREAK_MAX_PX = 2;
export const STREAK_MIN_PX = 0.6;
/** Rain and splashes fade out between NEAR_FADE_START (invisible) and NEAR_FADE_END (full) world units from the camera. */
export const NEAR_FADE_START = 1.5;
export const NEAR_FADE_END = 6;

/** Smoothstep fade 0 at or below `start`, 1 at or beyond `end`, monotonic in between. */
export function nearFadeRange(distance: number, start: number, end: number): number {
  const t = clamp01((distance - start) / (end - start));
  return t * t * (3 - 2 * t);
}
export const nearFade = (distance: number): number => nearFadeRange(distance, NEAR_FADE_START, NEAR_FADE_END);

/** Pixels per world unit at distance 1 for a vertical field of view (degrees) and a viewport height (px). */
export const projectionScalePx = (fovDeg: number, viewportHeightPx: number): number =>
  viewportHeightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));

/** On-screen width in px of a streak `worldWidth` wide at `distance`, clamped to [STREAK_MIN_PX, STREAK_MAX_PX]. */
export function streakWidthPx(worldWidth: number, distance: number, fovDeg: number, viewportHeightPx: number): number {
  const raw = (worldWidth * projectionScalePx(fovDeg, viewportHeightPx)) / Math.max(distance, 1e-6);
  return Math.min(STREAK_MAX_PX, Math.max(STREAK_MIN_PX, raw));
}
