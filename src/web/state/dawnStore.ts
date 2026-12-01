import { useEffect, useSyncExternalStore } from "react";
import { stepDawn } from "./dawn";
import { clampFrameDelta } from "./visibility";

// One shared dawn value (0 night, 1 sunrise). The driver in App steps it; the scene reads it each frame
// with getDawn(), and DOM components subscribe with useDawnValue().
let value = 0;
const listeners = new Set<() => void>();

export const getDawn = (): number => value;
export function setDawn(v: number): void {
  if (v === value) return;
  value = v;
  for (const l of listeners) l();
}
export const subscribeDawn = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Subscribe to the dawn value (re-renders on every change; use only in small components). */
export function useDawnValue(): number {
  return useSyncExternalStore(subscribeDawn, getDawn, getDawn);
}

/** Subscribe to a value derived from dawn; re-renders only when the derived value changes. */
export function useDawnSelector<T>(select: (dawn: number) => T): T {
  return useSyncExternalStore(subscribeDawn, () => select(value), () => select(value));
}

/** Steps the dawn toward `target` (0 or 1): about 4 s up, 1.5 s down, or instantly with reduced motion. */
export function useDawnDriver(target: 0 | 1, reducedMotion: boolean): void {
  useEffect(() => {
    if (reducedMotion) {
      setDawn(target);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // A frame after a hidden tab must not finish the dawn at once.
      const next = stepDawn(value, target, clampFrameDelta(now - last), false);
      last = now;
      setDawn(next);
      if (next !== target) raf = requestAnimationFrame(tick);
    };
    if (value !== target) raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reducedMotion]);
}
