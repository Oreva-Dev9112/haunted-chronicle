import { useEffect, useRef } from "react";
import { pageNow } from "./visibility";
import { STORM_SEED, THUNDER_DELAY_MS, nextStrike, strikeTimeMs } from "../scene/weather";

/**
 * The storm clock starts the first time the cursed, unfinished view is shown (the JINX Reveal swap,
 * or page load when the curse already happened). It never restarts during the page's life.
 */
let startMs: number | null = null;
// The tab-hidden time does not count: the storm resumes where it stopped (task 23.20).
const now = (): number => pageNow();

export function startStormClock(at: number = now()): void {
  if (startMs === null) startMs = at;
}
/** ms since the storm started, or null before it started. */
export function stormElapsedMs(at: number = now()): number | null {
  return startMs === null ? null : at - startMs;
}
/** Test helper. */
export function resetStormClock(): void {
  startMs = null;
}

/** True while the storm may show: cursed (night) view that is not finished. */
export function stormActive(view: { ambience: "day" | "night"; finished: boolean } | null): boolean {
  return view !== null && view.ambience === "night" && !view.finished;
}

export interface ThunderSink {
  thunder(seed: number, index: number, delaySec: number): void;
}

/**
 * Starts the storm clock when `active` first turns true, and calls `sink.thunder` at each strike
 * while active, asking for the sound THUNDER_DELAY_MS later. The sink decides whether sound is on.
 */
export function useStormDriver(active: boolean, sink: ThunderSink, seed: number = STORM_SEED): void {
  const sinkRef = useRef(sink);
  sinkRef.current = sink;
  useEffect(() => {
    if (!active) return;
    startStormClock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (index: number) => {
      const elapsed = stormElapsedMs() ?? 0;
      timer = setTimeout(() => {
        sinkRef.current.thunder(seed, index, THUNDER_DELAY_MS / 1000);
        arm(index + 1);
      }, Math.max(0, strikeTimeMs(seed, index) - elapsed));
    };
    arm(nextStrike(seed, stormElapsedMs() ?? 0).index);
    return () => clearTimeout(timer);
  }, [active, seed]);
}
