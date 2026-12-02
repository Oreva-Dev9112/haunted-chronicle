// Pure blink timing for Citizen eyes (task 28.3 to 28.5, requirement 26). The face shader mirrors these numbers
// exactly: it gets (period, phase, close, second) per instance and the uniforms time, strike age, stared index and calm.
// No three or React imports; allocation-free where it runs per frame.
import type { Expression } from "@core/view";
import { FLINCH_MS, flinchStaggerMs } from "./cartoon";

export type BlinkMood = "happy" | "scared" | "sick";

/** Per mood: period range (ms) and close duration range (ms). Scared closes twice per cycle. */
export const BLINK_TIMING = {
  happy: { periodMinMs: 3000, periodMaxMs: 6000, closeMinMs: 150, closeMaxMs: 200 },
  scared: { periodMinMs: 1000, periodMaxMs: 3000, closeMinMs: 80, closeMaxMs: 80 },
  sick: { periodMinMs: 4000, periodMaxMs: 7000, closeMinMs: 350, closeMaxMs: 450 },
} as const;
/** The scared double blink: the second close starts this long after the first one starts (80 ms closed, 120 ms open, 80 ms closed). */
export const DOUBLE_BLINK_SECOND_MS = 200;

/** Blink mood of an expression (praying, which is never shown, counts as happy). */
export const blinkMood = (e: Expression): BlinkMood => (e === "scared" ? "scared" : e === "sick" ? "sick" : "happy");

/** Deterministic value in [0, 1) from a seed and a salt. */
export function seedUnit(seed: number, salt: number): number {
  let h = Math.imul((seed | 0) ^ Math.imul(salt, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface BlinkParams {
  /** Whole cycle length (ms). */
  periodMs: number;
  /** Offset into the cycle at t = 0 (ms, 0..period), so citizens are out of sync. */
  phaseMs: number;
  /** Length of one close (ms). */
  closeMs: number;
  /** Start of the second close within the cycle (ms), or -1 for a single blink. */
  secondMs: number;
}
export const newBlinkParams = (): BlinkParams => ({ periodMs: 1, phaseMs: 0, closeMs: 0, secondMs: -1 });

/** The blink parameters of a citizen with `mood` and `seed`. Deterministic; written into `out`. */
export function blinkParams(mood: BlinkMood, seed: number, out: BlinkParams): BlinkParams {
  const t = BLINK_TIMING[mood];
  out.periodMs = Math.round(t.periodMinMs + seedUnit(seed, 1) * (t.periodMaxMs - t.periodMinMs));
  out.phaseMs = Math.floor(seedUnit(seed, 2) * out.periodMs);
  out.closeMs = Math.round(t.closeMinMs + seedUnit(seed, 3) * (t.closeMaxMs - t.closeMinMs));
  out.secondMs = mood === "scared" ? DOUBLE_BLINK_SECOND_MS : -1;
  return out;
}

/** True while the cycle position `tMs` (plus phase) is inside a close. The shader does the same with mod(). */
export function blinkClosedAt(p: BlinkParams, tMs: number): boolean {
  const cyc = (((tMs + p.phaseMs) % p.periodMs) + p.periodMs) % p.periodMs;
  return cyc < p.closeMs || (p.secondMs >= 0 && cyc >= p.secondMs && cyc < p.secondMs + p.closeMs);
}

const scratch = newBlinkParams();
/** True when a citizen's eyes are shut by their own blink at `tMs` (ignoring the stare, Reduced_Motion and strikes). */
export function blinkState(mood: BlinkMood, seed: number, tMs: number): boolean {
  return blinkClosedAt(blinkParams(mood, seed, scratch), tMs);
}

/** True while a scared face squeezes its eyes shut: during its flinch (the strike's age minus the citizen's stagger, FLINCH_MS long). */
export function squeezeActive(mood: BlinkMood, index: number, strikeAgeMs: number): boolean {
  if (mood !== "scared") return false;
  const age = strikeAgeMs - flinchStaggerMs(index);
  return age > 0 && age < FLINCH_MS;
}

export interface EyeGate {
  reducedMotion: boolean;
  /** The Chronicler orb is staring at this citizen. */
  stared: boolean;
  /** Age (ms) of the latest strike (Infinity or a big number: none). Only Cursed scared faces squeeze. */
  strikeAgeMs: number;
  /** The citizen's index (the flinch stagger depends on it). */
  index: number;
}

/**
 * Whether a citizen's eyes are shut at `tMs`: never under Reduced_Motion, never while the orb stares at it (no blink
 * and no squeeze; the eyes stay wide open), otherwise its own blink or the strike squeeze.
 */
export function eyesClosed(mood: BlinkMood, seed: number, tMs: number, gate: EyeGate): boolean {
  if (gate.reducedMotion || gate.stared) return false;
  return blinkState(mood, seed, tMs) || squeezeActive(mood, gate.index, gate.strikeAgeMs);
}

/** Strike age sent to the shader when no strike has flashed (any value above the flinch window). */
export const NO_STRIKE_AGE = 1e9;
