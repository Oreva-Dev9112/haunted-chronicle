import { useCallback, useState } from "react";

/** Render quality tiers, best first. `off` renders plain, with no postprocessing or effects. */
export type QualityTier = "high" | "medium" | "low" | "off";

export const QUALITY_TIERS: readonly QualityTier[] = ["high", "medium", "low", "off"];

export interface FpsSample {
  atMs: number;
  fps: number;
}

export interface QualityFlags {
  ssao: boolean;
  bloom: boolean;
  tiltShift: boolean;
  grain: boolean;
  vignette: boolean;
  /** `post` = outline in the postprocessing composer, `hull` = inverted-hull meshes, `none` = no outline. */
  outline: "post" | "hull" | "none";
}

export interface QualityOptions {
  /** Best tier the controller may use (manual cap). Defaults to `high`. */
  cap?: QualityTier;
  /** When the tier last changed. Samples older than this are ignored, so the tier cannot flap. */
  lastChangeMs?: number;
}

export const DOWNGRADE_FPS = 30;
export const DOWNGRADE_AFTER_MS = 2000;
export const UPGRADE_FPS = 50;
export const UPGRADE_AFTER_MS = 10000;
export const LARGE_VILLAGE_FILES = 150;
/** A window counts as covered when samples reach within this many ms of both its ends. */
const COVER_TOLERANCE_MS = 500;

const rank = (t: QualityTier): number => QUALITY_TIERS.indexOf(t);

/** Clamp a tier so it is no better than the cap. */
export function clampToCap(tier: QualityTier, cap: QualityTier = "high"): QualityTier {
  return rank(tier) < rank(cap) ? cap : tier;
}

/** Tier to start with: `low` above 150 files, otherwise `high`, never better than the cap. */
export function initialQuality(fileCount: number, cap: QualityTier = "high"): QualityTier {
  return clampToCap(fileCount > LARGE_VILLAGE_FILES ? "low" : "high", cap);
}

/** Samples of the last `windowMs` ms, or null if they do not cover the whole window. */
function windowSamples(samples: readonly FpsSample[], nowMs: number, windowMs: number, sinceMs: number): FpsSample[] | null {
  const start = Math.max(nowMs - windowMs, sinceMs);
  if (start > nowMs - windowMs) return null; // a recent change leaves too little history
  const inWindow = samples.filter((s) => s.atMs >= start && s.atMs <= nowMs && Number.isFinite(s.fps));
  if (inWindow.length === 0) return null;
  const first = Math.min(...inWindow.map((s) => s.atMs));
  const last = Math.max(...inWindow.map((s) => s.atMs));
  if (first - start > COVER_TOLERANCE_MS || nowMs - last > COVER_TOLERANCE_MS) return null;
  return inWindow;
}

const average = (xs: readonly FpsSample[]): number => xs.reduce((a, s) => a + s.fps, 0) / xs.length;

/**
 * Next tier. Pure: all time comes from `nowMs` and the sample timestamps.
 * Drops one tier when the average fps over the last 2 s is under 30.
 * Rises one tier only when every sample of the last 10 s is above 50 and the cap allows it.
 */
export function nextQuality(
  current: QualityTier,
  fpsSamples: readonly FpsSample[],
  fileCount: number,
  nowMs: number,
  options: QualityOptions = {},
): QualityTier {
  const cap = options.cap ?? "high";
  const since = options.lastChangeMs ?? -Infinity;
  const tier = clampToCap(current, cap);
  if (tier !== current) return tier;

  const down = windowSamples(fpsSamples, nowMs, DOWNGRADE_AFTER_MS, since);
  if (down && average(down) < DOWNGRADE_FPS) {
    return rank(tier) < rank("off") ? QUALITY_TIERS[rank(tier) + 1] : tier;
  }

  const up = windowSamples(fpsSamples, nowMs, UPGRADE_AFTER_MS, since);
  if (up && up.every((s) => s.fps > UPGRADE_FPS) && rank(tier) > rank(cap)) {
    const better = QUALITY_TIERS[rank(tier) - 1];
    // A big village does not climb above `low` on its own.
    if (fileCount > LARGE_VILLAGE_FILES && rank(better) < rank("low")) return tier;
    return better;
  }
  return tier;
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

export function isQualityTier(v: unknown): v is QualityTier {
  return typeof v === "string" && (QUALITY_TIERS as readonly string[]).includes(v);
}

/** Reads `?quality=` from a query string. Returns null when absent or not a tier. */
export function parseQualityOverride(search: string): QualityTier | null {
  const v = new URLSearchParams(search).get("quality");
  return isQualityTier(v) ? v : null;
}

/**
 * Quality state for the Village. A `?quality=` URL value or a switch choice is a manual cap,
 * and the controller never upgrades past it. Feed it `fps` samples through `report`.
 */
export function useQuality(fileCount: number, search: string = typeof location === "undefined" ? "" : location.search) {
  const [cap, setCapState] = useState<QualityTier>(() => parseQualityOverride(search) ?? "high");
  const [tier, setTier] = useState<QualityTier>(() => initialQuality(fileCount, parseQualityOverride(search) ?? "high"));
  const [changedAt, setChangedAt] = useState<number>(-Infinity);

  const setCap = useCallback((t: QualityTier) => {
    setCapState(t);
    setTier(t);
  }, []);

  const report = useCallback(
    (samples: readonly FpsSample[], nowMs: number) => {
      const next = nextQuality(tier, samples, fileCount, nowMs, { cap, lastChangeMs: changedAt });
      if (next !== tier) {
        setTier(next);
        setChangedAt(nowMs);
      }
    },
    [tier, cap, fileCount, changedAt],
  );

  return { tier, cap, setCap, report, flags: qualityFlags(tier) };
}
