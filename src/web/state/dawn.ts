// Pure helpers for the finish moment ("the dawn"). No three, React or DOM imports, so they run in node tests.
// `dawn` is 0 (the cursed night) to 1 (the warm sunrise). Scene code reads it from the view model's `finished`
// flag only (via dawnTarget), never from WorldState.
import type { VillageViewModel } from "@core/view";

/** Time to reach the full dawn after "It is finished", and to return to the cursed night when the flag clears. */
export const DAWN_RISE_MS = 4000;
export const DAWN_FALL_MS = 1500;

/**
 * Dawn target for a view: 1 only for the Cursed_View of a finished world. The Cozy_View never carries
 * `finished` (it conceals the real state), so a Cozy preview keeps the cozy look.
 */
export function dawnTarget(view: Pick<VillageViewModel, "mode" | "finished"> | boolean | null | undefined): 0 | 1 {
  if (typeof view === "boolean") return view ? 1 : 0;
  return view && view.mode === "cursed" && view.finished ? 1 : 0;
}

/** Advance `current` toward `target` (0 or 1) by `dtMs`. Reduced motion jumps straight to the target. */
export function stepDawn(current: number, target: number, dtMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return target;
  if (!(dtMs > 0)) return current;
  if (current < target) return Math.min(target, current + dtMs / DAWN_RISE_MS);
  if (current > target) return Math.max(target, current - dtMs / DAWN_FALL_MS);
  return current;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
/** Smooth ease so the sun does not start or stop abruptly. Monotonic, 0 -> 0, 1 -> 1. */
export const easeDawn = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

export const lerp = (a: number, b: number, t: number): number => (t <= 0 ? a : t >= 1 ? b : a + (b - a) * t);

const parseHex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (c: readonly number[]): string => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Mix two "#rrggbb" colours. Exactly `a` at t <= 0 and exactly `b` at t >= 1. */
export function lerpHex(a: string, b: string, t: number): string {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex([lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t)]);
}

/** "Warmth" of a colour: red minus blue, 0 to 255. Higher is warmer. */
export const warmth = (hex: string): number => {
  const [r, , b] = parseHex(hex);
  return r - b;
};

// ---- Light, sky, fog, exposure ------------------------------------------------------------

/** Same shape as the Look in Sky.tsx (kept structural so this file stays free of three and React). */
export interface LookLike {
  bg: string;
  fog: string;
  sun: string;
  sunIntensity: number;
  sunPos: readonly [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
}

/**
 * Sunrise: a strong, warm gold, low sun (about 18 degrees; the cozy day sun is about 46), warm hemisphere
 * light, a peach fog and exposure above the cozy 1.05.
 */
export const DAWN_LOOK: LookLike = {
  bg: "#ffd9a8",
  fog: "#ffd9b0",
  sun: "#ffbe5c",
  sunIntensity: 4.6,
  sunPos: [28, 11, 20],
  hemiSky: "#ffe6c8",
  hemiGround: "#8a6a3a",
  hemiIntensity: 1.5,
  exposure: 1.25,
};
/** Warm gradient sky: soft blue at the top, peach gold at the horizon. */
export const DAWN_SKY_TOP = "#9fc7ea";
export const DAWN_SKY_BOTTOM = "#ffc48f";
/** Fog distances at dawn are this many times the cursed range, so the whole island is clear. */
export const DAWN_FOG_FACTOR = 3;

/** Sun elevation in degrees above the horizon. */
export const sunElevationDeg = (p: readonly [number, number, number]): number => (Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180) / Math.PI;

/**
 * Sun position between two points, mixed as azimuth, elevation and distance. A straight line between the
 * night and dawn positions would pass almost overhead; this way the elevation falls steadily.
 */
export function lerpSunPos(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  if (t <= 0) return [a[0], a[1], a[2]];
  if (t >= 1) return [b[0], b[1], b[2]];
  const polar = (p: readonly [number, number, number]) => ({ az: Math.atan2(p[2], p[0]), el: Math.atan2(p[1], Math.hypot(p[0], p[2])), r: Math.hypot(p[0], p[1], p[2]) });
  const pa = polar(a);
  const pb = polar(b);
  let da = pb.az - pa.az;
  if (da > Math.PI) da -= 2 * Math.PI;
  if (da < -Math.PI) da += 2 * Math.PI;
  const az = pa.az + da * t;
  const el = lerp(pa.el, pb.el, t);
  const r = lerp(pa.r, pb.r, t);
  return [r * Math.cos(el) * Math.cos(az), r * Math.sin(el), r * Math.cos(el) * Math.sin(az)];
}

/** Lighting between a base (night) look and the sunrise. Exactly `base` at 0 and DAWN_LOOK at 1. */
export function dawnLook(base: LookLike, dawn: number): LookLike {
  const e = easeDawn(dawn);
  return {
    bg: lerpHex(base.bg, DAWN_LOOK.bg, e),
    fog: lerpHex(base.fog, DAWN_LOOK.fog, e),
    sun: lerpHex(base.sun, DAWN_LOOK.sun, e),
    sunIntensity: lerp(base.sunIntensity, DAWN_LOOK.sunIntensity, e),
    sunPos: lerpSunPos(base.sunPos, DAWN_LOOK.sunPos, e),
    hemiSky: lerpHex(base.hemiSky, DAWN_LOOK.hemiSky, e),
    hemiGround: lerpHex(base.hemiGround, DAWN_LOOK.hemiGround, e),
    hemiIntensity: lerp(base.hemiIntensity, DAWN_LOOK.hemiIntensity, e),
    exposure: lerp(base.exposure, DAWN_LOOK.exposure, e),
  };
}

/** Top and bottom colours of the sky gradient. At dawn 0 both equal the night background. */
export function dawnSky(baseBg: string, dawn: number): { top: string; bottom: string } {
  const e = easeDawn(dawn);
  return { top: lerpHex(baseBg, DAWN_SKY_TOP, e), bottom: lerpHex(baseBg, DAWN_SKY_BOTTOM, e) };
}

/** Fog near and far: the base range lifts to DAWN_FOG_FACTOR times as far. */
export function dawnFogRange(base: readonly [number, number], dawn: number): [number, number] {
  const e = easeDawn(dawn);
  return [lerp(base[0], base[0] * DAWN_FOG_FACTOR, e), lerp(base[1], base[1] * DAWN_FOG_FACTOR, e)];
}

// ---- Night tints --------------------------------------------------------------------------

/** Dawn in 20 steps, so tint-driven components re-render about 20 times over the sunrise, not every frame. */
export const quantiseDawn = (d: number): number => Math.round(clamp01(d) * 20) / 20;
/** A night tint fading to white (no tint) as the sun rises. */
export const dawnTint = (hex: string, dawn: number): string => lerpHex(hex, "#ffffff", easeDawn(dawn));

/**
 * Ground colour (a vertex colour, not a multiplying tint) between the night colour and the cozy grass.
 * Exactly `night` at dawn 0 and exactly `grass` at dawn 1, so the finished village ends on the cozy green.
 */
export const dawnGround = (night: string, grass: string, dawn: number): string => lerpHex(night, grass, easeDawn(dawn));

// ---- Clouds -------------------------------------------------------------------------------

/** Must match CLOUD_LOOK.dark in scene/sceneMath.ts, so the dawn starts from the cursed clouds. */
export const CLOUD_NIGHT_COLOR = "#2e3a4c";
export const CLOUD_DAWN_COLOR = "#fff0d2";
export const CLOUD_NIGHT_OPACITY = 0.58;
export const CLOUD_DAWN_OPACITY = 0.7;
export const cloudDawnColor = (dawn: number): string => lerpHex(CLOUD_NIGHT_COLOR, CLOUD_DAWN_COLOR, easeDawn(dawn));
export const cloudDawnOpacity = (dawn: number): number => lerp(CLOUD_NIGHT_OPACITY, CLOUD_DAWN_OPACITY, easeDawn(dawn));

// ---- Bats ---------------------------------------------------------------------------------

/** Bats have flown off and are removed at this dawn value. */
export const BATS_GONE_AT = 0.6;

export interface BatFlight {
  /** False once the flock has left; the bats are then not rendered. */
  present: boolean;
  /** Horizontal distance (world units, before island scaling) the bats have drifted outward. */
  outward: number;
  /** Height gained. */
  up: number;
  /** Size multiplier, 1 down to 0. */
  scale: number;
}

export const BAT_FLY_OUT = 70;
export const BAT_FLY_UP = 30;

export function batFlight(dawn: number): BatFlight {
  const f = clamp01(dawn / BATS_GONE_AT);
  const e = f * f;
  return { present: f < 1, outward: BAT_FLY_OUT * e, up: BAT_FLY_UP * e, scale: 1 - f };
}

// ---- Castle eyes --------------------------------------------------------------------------

/** The eyes finish closing at this dawn value. */
export const EYES_CLOSED_AT = 0.5;
/** Vertical scale of the glowing slits: 1 open, 0 closed. */
export const castleEyeOpenness = (dawn: number): number => 1 - clamp01(dawn / EYES_CLOSED_AT);

// ---- Chronicler orb ring ------------------------------------------------------------------

export const RING_RED = { color: "#4a0a0a", emissive: "#ff2a2a" } as const;
export const RING_GOLD = { color: "#6a4a0a", emissive: "#ffc933" } as const;
export function ringColors(dawn: number): { color: string; emissive: string } {
  const e = easeDawn(dawn);
  return { color: lerpHex(RING_RED.color, RING_GOLD.color, e), emissive: lerpHex(RING_RED.emissive, RING_GOLD.emissive, e) };
}

// ---- Title --------------------------------------------------------------------------------

export const CURSED_TITLE = "Nevermerge";
/** Opacity of the cursed title and of the project name; they cross-fade. */
export function titleBlend(dawn: number): { cursed: number; project: number } {
  const e = easeDawn(dawn);
  return { cursed: 1 - e, project: e };
}
/** The text shown once the blend has settled: the project name when finished, otherwise "Nevermerge". */
export function titleText(dawn: number, projectName: string | null): string {
  return dawn >= 1 && projectName ? projectName : CURSED_TITLE;
}
