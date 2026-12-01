import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { ADAPTIVE_PAUSE_GAP_MS, newAdaptiveState, pauseAdaptive, stepAdaptive, type DegradeLevel, type QualityTier } from "../state/quality";
import { onPageHidden, pageNow } from "../state/visibility";
import { readStatsAllowed } from "../state/stats";

/** Measuring aid, localhost only like `?rain=` (never in the demo build): `?adaptive=0` keeps the controller from stepping, so draw calls can be read at full quality. */
export const adaptiveDisabled = (): boolean => readStatsAllowed() && new URLSearchParams(location.search).get("adaptive") === "0";

/** Frames are averaged over this long before one fps sample is fed to the controller (a lone spike is not a sample). */
export const FPS_SAMPLE_MS = 500;

/**
 * The one frame sampler for the adaptive controller (task 23.20): turns real frame times into fps samples
 * every half second and steps the degrade level when stepAdaptive says so. It only ever steps up. A manual
 * tier choice (`tier`, or `level` reset to 0) restarts the grace period. Hidden-tab time never counts.
 */
export function AdaptiveQuality({ tier, level, onLevel }: { tier: QualityTier; level: DegradeLevel; onLevel: (level: DegradeLevel) => void }) {
  const state = useMemo(() => newAdaptiveState(pageNow()), []);
  const off = useMemo(adaptiveDisabled, []);
  const bucket = useRef({ ms: 0, frames: 0 });
  const onLevelRef = useRef(onLevel);
  onLevelRef.current = onLevel;
  // A manual choice resets the level to 0 (or changes the tier): follow it and wait out the grace period.
  useEffect(() => {
    state.level = level;
    pauseAdaptive(state, pageNow());
    bucket.current.ms = 0;
    bucket.current.frames = 0;
  }, [state, tier, level]);
  useEffect(
    () =>
      onPageHidden(() => {
        pauseAdaptive(state, pageNow());
        bucket.current.ms = 0;
        bucket.current.frames = 0;
      }),
    [state],
  );
  useFrame((_, dt) => {
    const b = bucket.current;
    const ms = dt * 1000;
    if (ms > ADAPTIVE_PAUSE_GAP_MS) {
      // A stall or a resume, not a slow frame.
      pauseAdaptive(state, pageNow());
      b.ms = 0;
      b.frames = 0;
      return;
    }
    b.ms += ms;
    b.frames += 1;
    if (b.ms < FPS_SAMPLE_MS) return;
    const fps = (b.frames * 1000) / b.ms;
    b.ms = 0;
    b.frames = 0;
    if (stepAdaptive(state, fps, pageNow()) && !off) onLevelRef.current(state.level);
  });
  return null;
}
