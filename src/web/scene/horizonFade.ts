// Pure maths for the cursed open sea's fade into the sky (task 23.18). No three, React or clock.
import { WATER_RING_WIDTH } from "@core/scenery";

/** The open sea is fully the fog (sky) colour this many world units past the water ring's outer edge. */
export const HORIZON_FADE_LENGTH = 14;

/**
 * World distance from the island centre where the sea starts to melt into the sky, and where it is
 * fully the sky colour. The hex water ring ends about 2 * (islandRadius + WATER_RING_WIDTH) out (tiles are 2 wide).
 */
export function horizonFadeRange(islandRadius: number): [number, number] {
  const start = 2 * (Math.max(islandRadius, 0) + WATER_RING_WIDTH) - 2;
  return [start, start + HORIZON_FADE_LENGTH];
}

/** 0 up to `start`, 1 from `end`, smooth between. */
export function horizonFadeMix(distance: number, start: number, end: number): number {
  if (!(end > start)) return distance >= end ? 1 : 0;
  const t = Math.min(1, Math.max(0, (distance - start) / (end - start)));
  return t * t * (3 - 2 * t);
}
