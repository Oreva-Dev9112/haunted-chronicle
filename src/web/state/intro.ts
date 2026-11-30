import { useCallback, useEffect, useState } from "react";
import type { Phase } from "@core/types";

/**
 * The intro (req 7.1, 7.5-7.9): the cozy welcome screen (title, file-count subtitle and the intro
 * line) fading in on top of the cozy village. It plays from page load until the user skips it or
 * the curse begins (the JINX takes over the screen). Presentation only: it never touches the Phase,
 * the View_Mode or the World_State.
 */
export interface IntroState {
  /** True while the welcome screen is up. */
  playing: boolean;
  /** Bumped on every replay so the intro remounts and its animation starts from the beginning. */
  run: number;
}

export const INTRO_START: IntroState = { playing: true, run: 0 };
/** Skip: end the intro now. */
export const skipIntro = (s: IntroState): IntroState => (s.playing ? { ...s, playing: false } : s);
/** Replay: play the intro from the start (a new run). */
export const replayIntro = (s: IntroState): IntroState => ({ playing: true, run: s.run + 1 });

export interface IntroControls extends IntroState {
  onSkip: () => void;
  onReplay: () => void;
}

/** Intro state for one Village mount. The curse ends the intro; the cozy welcome cannot replay after it. */
export function useIntro(phase: Phase): IntroControls {
  const [state, setState] = useState<IntroState>(INTRO_START);
  useEffect(() => {
    if (phase === "cursed") setState(skipIntro);
  }, [phase]);
  const onSkip = useCallback(() => setState(skipIntro), []);
  const onReplay = useCallback(() => setState(replayIntro), []);
  return { ...state, playing: state.playing && phase === "cozy", onSkip, onReplay };
}
