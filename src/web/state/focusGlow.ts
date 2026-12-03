// Chronicle focus glow state (req 29): which citizen glows and since when (page time, see visibility.ts).
// Presentation only, never WorldState and never saved. Started only by a Chronicle entry focus; ended early by a click on
// that citizen, a selection of another citizen, or a camera move by the user. Readers allocate nothing.
import { pageNow } from "./visibility";

let target: string | null = null;
let startMs = 0;

/** Start the glow on a citizen (by path). Repeating the same citizen restarts it. */
export function startGlow(path: string, nowMs: number = pageNow()): void {
  target = path;
  startMs = nowMs;
}

/** End the glow early. */
export function endGlow(): void {
  target = null;
}

/** The glowing citizen's path, or null when nothing glows. */
export function getGlowTarget(): string | null {
  return target;
}

/** Page time at which the current glow started (meaningful only while getGlowTarget() is not null). */
export function getGlowStart(): number {
  return startMs;
}

