// When the JINX happened (task 23.27): the fog roll and the rain ramp (scene/jinxIntro.ts) count from here. Presentation only.
// Set only by the Reveal swap that follows a real jinxSeq change; a page loaded on an already cursed village and a Preview
// switch never set it, so they show the fog and the rain at full at once.
import { JINX_INTRO_MS } from "../scene/jinxIntro";
import { resetStormClock, startStormClock } from "./storm";
import { stormDirector } from "./stormFx";
import { pageNow } from "./visibility";

let startMs: number | null = null;
/** Set by a real JINX, cleared by the first thunder after it: the scream belongs to that one thunder. */
let screamPending = false;

/** True once, for the first thunder after a real JINX; false for a loaded cursed village and a Preview switch. */
export function takeJinxScream(): boolean {
  const p = screamPending;
  screamPending = false;
  return p;
}

/**
 * The JINX swap happened `at` (page clock ms): the storm starts from zero now, so its first strike lands at the end of the fog
 * roll. A Preview of the Cursed view before the curse may have started the storm clock already; it starts over.
 */
export function beginJinxIntro(at: number = pageNow()): void {
  resetStormClock();
  startStormClock(at);
  stormDirector.reset();
  startMs = at;
  screamPending = true;
}

/** Ms since the JINX swap, or null: no intro (not a real JINX, it is over, or `reduced`: everything shows in its final state). */
export function jinxIntroElapsed(reduced: boolean, at: number = pageNow()): number | null {
  if (startMs === null || reduced) return null;
  const t = at - startMs;
  if (t >= JINX_INTRO_MS) {
    startMs = null;
    return null;
  }
  return Math.max(0, t);
}

/** Test helper. */
export function resetJinxIntro(): void {
  startMs = null;
  screamPending = false;
}
