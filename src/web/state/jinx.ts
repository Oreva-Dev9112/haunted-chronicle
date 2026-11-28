import { useEffect, useRef, useState } from "react";

/**
 * True only when a live observation sees `jinxSeq` go from null to a number.
 * `prev` is `undefined` before the first observation, so a page loaded after
 * the curse (jinxSeq already set) never replays JINX.
 */
export function isJinxTransition(prev: number | null | undefined, next: number | null): boolean {
  return prev === null && next !== null;
}

export interface RevealTiming {
  /** ms after which the projection swaps to the cursed view. */
  swapMs: number;
  /** ms after which the overlay is gone. */
  endMs: number;
}

export function revealTiming(reducedMotion: boolean): RevealTiming {
  return reducedMotion ? { swapMs: 400, endMs: 900 } : { swapMs: 600, endMs: 1600 };
}

export interface RevealState {
  playing: boolean;
  /** True once the projection has swapped to the cursed view (or no reveal is running). */
  swapped: boolean;
}

/** Plays the Reveal when `jinxSeq` goes null -> number while the page is open. */
export function useJinxReveal(
  loaded: boolean,
  jinxSeq: number | null,
  reducedMotion: boolean,
  onSwap: () => void,
): RevealState {
  const prev = useRef<number | null | undefined>(undefined);
  const [state, setState] = useState<RevealState>({ playing: false, swapped: true });
  const onSwapRef = useRef(onSwap);
  onSwapRef.current = onSwap;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    if (!loaded) return;
    const was = prev.current;
    prev.current = jinxSeq;
    if (!isJinxTransition(was, jinxSeq)) return;
    const t = revealTiming(reducedMotion);
    setState({ playing: true, swapped: false });
    timers.current.push(
      setTimeout(() => {
        onSwapRef.current();
        setState({ playing: true, swapped: true });
      }, t.swapMs),
      setTimeout(() => setState({ playing: false, swapped: true }), t.endMs),
    );
  }, [loaded, jinxSeq, reducedMotion]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  return state;
}
