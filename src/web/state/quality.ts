import { useCallback, useState } from "react";

/** Render quality tiers, best first. `off` renders plain, with no postprocessing or effects. */
export type QualityTier = "high" | "medium" | "low" | "off";

export const QUALITY_TIERS: readonly QualityTier[] = ["high", "medium", "low", "off"];

export interface QualityFlags {
  ssao: boolean;
  bloom: boolean;
  tiltShift: boolean;
  grain: boolean;
  vignette: boolean;
  /** `post` = outline in the postprocessing composer, `hull` = inverted-hull meshes, `none` = no outline. */
  outline: "post" | "hull" | "none";
}

export const LARGE_VILLAGE_FILES = 150;

const rank = (t: QualityTier): number => QUALITY_TIERS.indexOf(t);

/** Clamp a tier so it is no better than the cap. */
export function clampToCap(tier: QualityTier, cap: QualityTier = "high"): QualityTier {
  return rank(tier) < rank(cap) ? cap : tier;
}

/** Tier to start with: `low` above 150 files, otherwise `high`, never better than the cap. */
export function initialQuality(fileCount: number, cap: QualityTier = "high"): QualityTier {
  return clampToCap(fileCount > LARGE_VILLAGE_FILES ? "low" : "high", cap);
}

/** Which effects each tier switches on. */
export function qualityFlags(tier: QualityTier): QualityFlags {
  switch (tier) {
    case "high":
      return { ssao: true, bloom: true, tiltShift: true, grain: true, vignette: true, outline: "post" };
    case "medium":
      return { ssao: false, bloom: true, tiltShift: true, grain: true, vignette: true, outline: "post" };
    case "low":
      return { ssao: false, bloom: false, tiltShift: false, grain: false, vignette: false, outline: "hull" };
    case "off":
      return { ssao: false, bloom: false, tiltShift: false, grain: false, vignette: false, outline: "none" };
  }
}

// ---- Pixel ratio (task 23.20) --------------------------------------------------------------

/** Highest device pixel ratio the canvas renders at, per tier. A Retina screen (2) costs four times a ratio of 1. */
export const PIXEL_RATIO_CAP: Readonly<Record<QualityTier, number>> = { high: 1.5, medium: 1, low: 1, off: 1 };

/** Canvas pixel ratio for a tier: the device ratio capped by the tier, never below 1. Pure. */
export function pixelRatioFor(tier: QualityTier, devicePixelRatio: number): number {
  const device = Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return Math.max(1, Math.min(device, PIXEL_RATIO_CAP[tier]));
}

// ---- Adaptive degradation (task 23.20) ------------------------------------------------------
//
// The tier (high, medium, low, off) is the player's choice (or the `?quality=` override) and keeps its flags.
// On top of it the frame-rate controller applies a degrade level 0..3 that only ever goes up in a session:
//   0 nothing, 1 SSAO off, 2 also tilt-shift off, 3 also the fog, rain and splash counts halved.

export type DegradeLevel = 0 | 1 | 2 | 3;
export const MAX_DEGRADE: DegradeLevel = 3;
/** The controller steps down when the frame rate stays under this (was 45; a steady 30 fps keeps every effect) ... */
export const ADAPTIVE_FPS = 25;
/** ... for this long. */
export const ADAPTIVE_WINDOW_MS = 3000;
/** Samples are ignored for this long after a step and after a pause (compile spikes, resume). */
export const ADAPTIVE_GRACE_MS = 2000;
/** Samples are ignored for this long after the loading overlay is gone (first-use spikes and GC settle by then). */
export const ADAPTIVE_SETTLE_MS = 5000;
/** A gap this long between two samples is a pause (hidden tab, stall), not a slow frame. */
export const ADAPTIVE_PAUSE_GAP_MS = 1500;
/** Fewest samples a window needs before it can decide. */
export const ADAPTIVE_MIN_SAMPLES = 4;
/** Share of the fog puffs, rain streaks and splash rings kept at degrade level 3. */
export const DEGRADE_PARTICLE_SHARE = 0.5;
const RING = 16;
export interface AdaptiveState {
  level: DegradeLevel;
  ignoreUntilMs: number;
  lastSampleMs: number;
  /** The samples of the current window: time and fps, `count` of them (a ring of RING, oldest overwritten). */
  sampleMs: Float64Array;
  sampleFps: Float64Array;
  count: number;
  /** When the first sample of the current window arrived, or -1. */
  windowStartMs: number;
  scratch: Float64Array;
}
export function newAdaptiveState(nowMs: number): AdaptiveState {
  return { level: 0, ignoreUntilMs: nowMs + ADAPTIVE_GRACE_MS, lastSampleMs: nowMs, sampleMs: new Float64Array(RING), sampleFps: new Float64Array(RING), count: 0, windowStartMs: -1, scratch: new Float64Array(RING) };
}
function clearWindow(state: AdaptiveState): void {
  state.count = 0;
  state.windowStartMs = -1;
}
/** The tab was hidden or the page stalled: drop the running window and ignore the next samples. */
export function pauseAdaptive(state: AdaptiveState, nowMs: number): void {
  clearWindow(state);
  state.ignoreUntilMs = nowMs + ADAPTIVE_GRACE_MS;
  state.lastSampleMs = nowMs;
}
/** Median of the first `n` values of `values` (sorts them in place). 0 for n = 0. No allocation. */
export function medianOf(values: Float64Array | Float32Array, n: number): number {
  if (n <= 0) return 0;
  for (let i = 1; i < n; i++) {
    const v = values[i]!;
    let j = i - 1;
    while (j >= 0 && values[j]! > v) {
      values[j + 1] = values[j]!;
      j--;
    }
    values[j + 1] = v;
  }
  const mid = n >> 1;
  return n % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}
/**
 * Feeds one fps sample taken at `nowMs`. Steps the level up by one (and returns true) when the last 3 s of
 * samples are slow as a whole: their mean and their median are both under 25 fps. A few slow samples inside a
 * window (a freeze, a garbage collection) move the mean but not the median, so they never step on their own.
 * Samples before `ignoreUntilMs` are dropped. Never goes back down. Allocates nothing.
 */
export function stepAdaptive(state: AdaptiveState, fps: number, nowMs: number): boolean {
  if (nowMs - state.lastSampleMs > ADAPTIVE_PAUSE_GAP_MS) pauseAdaptive(state, nowMs);
  state.lastSampleMs = nowMs;
  if (nowMs < state.ignoreUntilMs || !Number.isFinite(fps)) {
    clearWindow(state);
    return false;
  }
  // Keep only the samples inside the window, then add this one.
  let n = 0;
  for (let i = 0; i < state.count; i++) {
    if (nowMs - state.sampleMs[i]! < ADAPTIVE_WINDOW_MS) {
      state.sampleMs[n] = state.sampleMs[i]!;
      state.sampleFps[n] = state.sampleFps[i]!;
      n++;
    }
  }
  if (n >= RING) n = RING - 1;
  state.sampleMs[n] = nowMs;
  state.sampleFps[n] = fps;
  state.count = n + 1;
  if (state.windowStartMs < 0) state.windowStartMs = nowMs;
  if (nowMs - state.windowStartMs < ADAPTIVE_WINDOW_MS || state.count < ADAPTIVE_MIN_SAMPLES) return false;
  let sum = 0;
  for (let i = 0; i < state.count; i++) {
    sum += state.sampleFps[i]!;
    state.scratch[i] = state.sampleFps[i]!;
  }
  const mean = sum / state.count;
  const median = medianOf(state.scratch, state.count);
  if (mean >= ADAPTIVE_FPS || median >= ADAPTIVE_FPS) return false;
  clearWindow(state);
  state.ignoreUntilMs = nowMs + ADAPTIVE_GRACE_MS;
  if (state.level >= MAX_DEGRADE) return false;
  state.level = (state.level + 1) as DegradeLevel;
  return true;
}
/** The tier's flags with the degrade level applied: SSAO off from level 1, tilt-shift off from level 2. */
export function effectiveFlags(tier: QualityTier, level: DegradeLevel = 0): QualityFlags {
  const f = qualityFlags(tier);
  return { ...f, ssao: f.ssao && level < 1, tiltShift: f.tiltShift && level < 2 };
}

/** Multiplier for the fog, rain and splash counts at a degrade level (1 until level 3, then one half). */
export function degradeParticleShare(level: DegradeLevel): number {
  return level >= 3 ? DEGRADE_PARTICLE_SHARE : 1;
}

const TIER_NAMES: Readonly<Record<QualityTier, string>> = { high: "High", medium: "Medium", low: "Low", off: "Off" };

/**
 * The read-only line in Settings: "High", or while the controller has degraded a tier "High (SSAO off)",
 * "High (no tilt-shift)", "High (reduced fog and rain)". Levels that change nothing for a tier show the plain name.
 */
export function qualityLabel(tier: QualityTier, level: DegradeLevel = 0): string {
  const base = TIER_NAMES[tier];
  const flags = qualityFlags(tier);
  if (level >= 3) return `${base} (reduced fog and rain)`;
  if (level >= 2 && flags.tiltShift) return `${base} (no tilt-shift)`;
  if (level >= 1 && flags.ssao) return `${base} (SSAO off)`;
  return base;
}

export function isQualityTier(v: unknown): v is QualityTier {
  return typeof v === "string" && (QUALITY_TIERS as readonly string[]).includes(v);
}

/** Reads `?quality=` from a query string. Returns null when absent or not a tier. */
export function parseQualityOverride(search: string): QualityTier | null {
  const v = new URLSearchParams(search).get("quality");
  return isQualityTier(v) ? v : null;
}

/**
 * Quality state for the Village. A `?quality=` URL value or a switch choice is the manual tier, and
 * choosing one resets the degrade level to 0. The frame-rate controller raises `degrade` (never lowers it)
 * through `degradeTo`.
 */
export function useQuality(fileCount: number, search: string = typeof location === "undefined" ? "" : location.search) {
  const [cap, setCapState] = useState<QualityTier>(() => parseQualityOverride(search) ?? "high");
  const [tier, setTier] = useState<QualityTier>(() => initialQuality(fileCount, parseQualityOverride(search) ?? "high"));
  const [degrade, setDegrade] = useState<DegradeLevel>(0);

  const setCap = useCallback((t: QualityTier) => {
    setCapState(t);
    setTier(t);
    setDegrade(0);
  }, []);

  /** Raise the level (the controller only steps up); lower values are ignored. */
  const degradeTo = useCallback((level: DegradeLevel) => setDegrade((cur) => (level > cur ? level : cur)), []);

  return { tier, cap, setCap, degrade, degradeTo, flags: effectiveFlags(tier, degrade), label: qualityLabel(tier, degrade) };
}
