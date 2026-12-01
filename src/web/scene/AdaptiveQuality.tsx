import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { ADAPTIVE_PAUSE_GAP_MS, ADAPTIVE_SETTLE_MS, medianOf, newAdaptiveState, pauseAdaptive, stepAdaptive, type DegradeLevel, type QualityTier } from "../state/quality";
import { onPageHidden, pageNow } from "../state/visibility";
import { readStatsAllowed } from "../state/stats";
/** Measuring aid, localhost only like `?rain=` (never in the demo build): `?adaptive=0` keeps the controller from stepping, so draw calls can be read at full quality. */
export const adaptiveDisabled = (): boolean => readStatsAllowed() && new URLSearchParams(location.search).get("adaptive") === "0";
/** Frames are collected over this long before one fps sample is fed to the controller (a lone spike is not a sample). */
export const FPS_SAMPLE_MS = 500;
/** Most frames one sample can hold (500 ms at 240 fps is 120; the rest is slack). */
const MAX_FRAMES = 256;
/**
 * The one frame sampler for the adaptive controller (task 23.20): turns real frame times into one fps sample every
 * half second and steps the degrade level when stepAdaptive says so. The sample is the fps of the bucket's MEDIAN
 * frame time, so a freeze or a garbage collection inside a bucket does not lower it. It only ever steps up. A manual
 * tier choice (`tier`, or `level` reset to 0) restarts the grace period. Hidden-tab time never counts, and neither
 * does the loading overlay (`warming`) or the first ADAPTIVE_SETTLE_MS after it goes.
 */
export function AdaptiveQuality({ tier, level, onLevel, warming = false }: { tier: QualityTier; level: DegradeLevel; onLevel: (level: DegradeLevel) => void; warming?: boolean }) {
  const state = useMemo(() => newAdaptiveState(pageNow()), []);
  const off = useMemo(adaptiveDisabled, []);
  const bucket = useRef({ ms: 0, frames: 0, times: new Float32Array(MAX_FRAMES) });
  const onLevelRef = useRef(onLevel);
  onLevelRef.current = onLevel;
  const reset = () => {
    bucket.current.ms = 0;
    bucket.current.frames = 0;
  };
  // A manual choice resets the level to 0 (or changes the tier): follow it and wait out the grace period.
  useEffect(() => {
    state.level = level;
    pauseAdaptive(state, pageNow());
    reset();
  }, [state, tier, level]);
  // The overlay and the warm-up renders are not the village: wait until it is gone, then let the first seconds settle.
  useEffect(() => {
    pauseAdaptive(state, pageNow());
    reset();
    if (!warming) state.ignoreUntilMs = pageNow() + ADAPTIVE_SETTLE_MS;
  }, [state, warming]);
  useEffect(
    () =>
      onPageHidden(() => {
        pauseAdaptive(state, pageNow());
        reset();
      }),
    [state],
  );
  useFrame((_, dt) => {
    if (warming) return;
    const b = bucket.current;
    const ms = dt * 1000;
    if (ms > ADAPTIVE_PAUSE_GAP_MS) {
      // A stall or a resume, not a slow frame.
      pauseAdaptive(state, pageNow());
      reset();
      return;
    }
    b.ms += ms;
    if (b.frames < MAX_FRAMES) b.times[b.frames++] = ms;
    if (b.ms < FPS_SAMPLE_MS) return;
    const median = medianOf(b.times, b.frames);
    const fps = median > 0 ? 1000 / median : 1000;
    reset();
    if (stepAdaptive(state, fps, pageNow()) && !off) onLevelRef.current(state.level);
  });
  return null;
}
