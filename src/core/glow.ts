/** Chronicle focus glow envelope (req 29). Pure: time comes in as `elapsedMs` since the glow started. */

/** Length of the glow in normal motion: 3 pulses, ending in a fade to exactly 0. */
export const GLOW_DURATION_MS = 3000;
/** Under Reduced_Motion the glow stays steady for GLOW_DURATION_MS, then fades out over this long. */
export const GLOW_REDUCED_FADE_MS = 300;

const PULSES = 3;
const PULSE_LOW = 0.55;
/** Fraction of the duration after which the overall fade-out ramp starts. */
const FADE_START = 0.7;

/**
 * Glow strength 0..1 at `elapsedMs` after the glow started.
 * Normal: a pulse wave between 0.55 and 1 (3 cycles in 3000 ms, starting at 0.55) times a smoothstep
 * fade over the last 30 %, so it is exactly 0 from 3000 ms on. Elapsed below 0 gives 0.
 * Reduced motion: steady 1 until 3000 ms, a linear fade over the next 300 ms, then 0.
 */
export function glowEnvelope(elapsedMs: number, reducedMotion: boolean): number {
  if (!(elapsedMs >= 0)) return 0;
  if (reducedMotion) {
    if (elapsedMs < GLOW_DURATION_MS) return 1;
    const k = (elapsedMs - GLOW_DURATION_MS) / GLOW_REDUCED_FADE_MS;
    return k >= 1 ? 0 : 1 - k;
  }
  if (elapsedMs >= GLOW_DURATION_MS) return 0;
  const x = elapsedMs / GLOW_DURATION_MS;
  const mid = (1 + PULSE_LOW) / 2;
  const amp = (1 - PULSE_LOW) / 2;
  const pulse = mid - amp * Math.cos(2 * Math.PI * PULSES * x);
  let fade = 1;
  if (x > FADE_START) {
    const u = (x - FADE_START) / (1 - FADE_START);
    fade = 1 - u * u * (3 - 2 * u);
  }
  return pulse * fade;
}
