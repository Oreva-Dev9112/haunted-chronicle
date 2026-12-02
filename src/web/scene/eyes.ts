// Glowing eyes in the dark windows of sick houses (task 23.27). Pure and deterministic: every house has its own plan from its
// seed (about every 6-20 s a pair of eyes fades in for 2-3 s, blinks once or twice, and fades out). No three, React or clock.
// Cursed view only (the caller builds none in the Cozy view). Reduced motion shows nothing: the eyes are a passing flourish.
import { hash01 } from "./lifeMath";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Gap between two appearances of a house's eyes (start to start), and how long they stay. */
export const EYE_PERIOD_MS: readonly [number, number] = [6000, 20000];
export const EYE_DURATION_MS: readonly [number, number] = [2000, 3000];
export const EYE_FADE_MS = 300;
/** One blink: the eyes close and open again within this long. */
export const EYE_BLINK_MS = 180;
/** Peak brightness of the glow (the shader scales the pale colour by it): faint. */
export const EYE_PEAK = 0.8;
/** Most houses that get eyes (the first by path); the one instanced mesh holds this many pairs. */
export const EYE_CAP = 64;

export interface EyePlan {
  periodMs: number;
  durationMs: number;
  /** Shifts the schedule so houses do not blink in step. */
  phaseMs: number;
  /** 1 or 2. */
  blinks: 1 | 2;
  /** When the blinks begin, ms after the eyes appear. */
  blinkAt1: number;
  blinkAt2: number;
  /** 0 pale yellow .. 1 red. */
  hue: number;
}

/** The plan of a house from its seed. */
export function eyePlan(seed: number): EyePlan {
  const periodMs = EYE_PERIOD_MS[0] + hash01(seed, 701) * (EYE_PERIOD_MS[1] - EYE_PERIOD_MS[0]);
  const durationMs = EYE_DURATION_MS[0] + hash01(seed, 702) * (EYE_DURATION_MS[1] - EYE_DURATION_MS[0]);
  return {
    periodMs,
    durationMs,
    phaseMs: hash01(seed, 703) * periodMs,
    blinks: hash01(seed, 704) < 0.5 ? 1 : 2,
    blinkAt1: durationMs * (0.28 + 0.1 * hash01(seed, 705)),
    blinkAt2: durationMs * (0.58 + 0.12 * hash01(seed, 706)),
    hue: hash01(seed, 707) < 0.35 ? 1 : 0,
  };
}

export interface EyeLook {
  /** 0..EYE_PEAK glow. 0: not there. */
  alpha: number;
  /** 1 open .. 0 closed (a blink). */
  open: number;
}
export const newEyeLook = (): EyeLook => ({ alpha: 0, open: 1 });

/** The eyes of a plan `tMs` after the scene started. Writes into `out`. `reduced`: never there. */
export function eyeAt(plan: EyePlan, tMs: number, reduced: boolean, out: EyeLook): EyeLook {
  out.alpha = 0;
  out.open = 1;
  if (reduced) return out;
  const local = (((tMs + plan.phaseMs) % plan.periodMs) + plan.periodMs) % plan.periodMs;
  if (local >= plan.durationMs) return out;
  out.alpha = EYE_PEAK * Math.min(smooth(local / EYE_FADE_MS), smooth((plan.durationMs - local) / EYE_FADE_MS));
  const blink = (at: number): number => {
    const k = (local - at) / EYE_BLINK_MS;
    return k > 0 && k < 1 ? Math.sin(Math.PI * k) : 0;
  };
  out.open = 1 - Math.max(blink(plan.blinkAt1), plan.blinks === 2 ? blink(plan.blinkAt2) : 0);
  return out;
}
