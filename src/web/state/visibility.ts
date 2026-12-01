// Hidden-tab handling (task 23.20). Pure helpers plus one small module-level page clock that stops while
// the tab is hidden, so the storm, the dawn and the camera glides resume where they left off instead of
// jumping ahead. Presentation only.

/** Longest frame step the scene may take (ms). A frame after a pause or a stall counts as this long at most. */
export const MAX_FRAME_DELTA_MS = 100;

/** R3F frame loop for the page state: nothing renders while the tab is hidden. */
export function visibilityFrameloop(hidden: boolean): "always" | "never" {
  return hidden ? "never" : "always";
}

/** A frame delta in ms, clamped to 0..MAX_FRAME_DELTA_MS (NaN and negatives become 0). */
export function clampFrameDelta(dtMs: number): number {
  if (!(dtMs > 0)) return 0;
  return Math.min(dtMs, MAX_FRAME_DELTA_MS);
}

/**
 * A clock that does not run while hidden. `now(atMs)` is the real time minus every hidden stretch so far.
 * Pure state machine: callers pass the real time in.
 */
export class PageClock {
  private hiddenSince: number | null = null;
  private pausedMs = 0;

  get hidden(): boolean {
    return this.hiddenSince !== null;
  }

  setHidden(hidden: boolean, atMs: number): void {
    if (hidden) {
      this.hiddenSince ??= atMs;
    } else if (this.hiddenSince !== null) {
      this.pausedMs += Math.max(0, atMs - this.hiddenSince);
      this.hiddenSince = null;
    }
  }

  /** Time that has passed while visible, on the same scale as `atMs`. Frozen while hidden. */
  now(atMs: number): number {
    return (this.hiddenSince ?? atMs) - this.pausedMs;
  }

  /** Total hidden time so far (ms). */
  get totalPausedMs(): number {
    return this.pausedMs;
  }
}

export const pageClock = new PageClock();

/** `performance.now()` without the time the tab spent hidden. */
export const pageNow = (): number => pageClock.now(typeof performance === "undefined" ? 0 : performance.now());

type HiddenListener = (hidden: boolean) => void;
const listeners = new Set<HiddenListener>();

/** Listen for the tab becoming hidden or visible. Returns the unsubscribe function. */
export function onPageHidden(listener: HiddenListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Applies a visibility change: moves the page clock and tells the listeners. */
export function applyPageHidden(hidden: boolean, atMs: number = typeof performance === "undefined" ? 0 : performance.now()): void {
  if (hidden === pageClock.hidden) return;
  pageClock.setHidden(hidden, atMs);
  for (const l of listeners) l(hidden);
}

/** Follows `document.visibilityState` for the page's life. Returns the cleanup. */
export function installPageVisibility(doc: Document = document): () => void {
  const sync = () => applyPageHidden(doc.hidden);
  doc.addEventListener("visibilitychange", sync);
  sync();
  return () => doc.removeEventListener("visibilitychange", sync);
}
