export const LIGHTNING_EVENTS_SECONDS = [37, 90, 131] as const;
export const LIGHTNING_CYCLE_SECONDS = 131;
export const LIGHTNING_DURATION_SECONDS = 0.16;

/**
 * Faint, single-pulse lightning. Event gaps are 37, 53 and 41 seconds including the cycle wrap,
 * so the schedule is deterministic and always remains inside the requested 30–60 second range.
 */
export function lightningLevel(elapsedSeconds: number, cursed: boolean, reducedMotion: boolean): number {
  if (!cursed || reducedMotion || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return 0;
  const t = elapsedSeconds % LIGHTNING_CYCLE_SECONDS;
  for (const event of LIGHTNING_EVENTS_SECONDS) {
    const age = t - event;
    if (age >= 0 && age < LIGHTNING_DURATION_SECONDS) {
      const phase = age / LIGHTNING_DURATION_SECONDS;
      return Math.sin(phase * Math.PI) * 0.22;
    }
  }
  return 0;
}
