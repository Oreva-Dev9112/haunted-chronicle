import { CASTLE_RADIUS, CASTLE_TILE, hexDistance } from "@core/layout";
import { islandRadiusFor } from "@core/scenery";
import type { VillageViewModel } from "@core/view";

/** Prototype camera (reference/look/Big3.tsx): position [0, 30, 27], fov 34, island radius 9. */
export const REFERENCE_POSITION: readonly [number, number, number] = [0, 30, 27];
export const REFERENCE_FOV = 34;
export const REFERENCE_ISLAND_RADIUS = 9;
/** Aspect the prototype framing was made for; narrower windows get extra distance. */
const REFERENCE_ASPECT = 1.6;

/** Island radius in tiles: sized from the file count, never less than farthest house or tombstone plus the margin (same rule as deriveScenery). */
export function islandRadiusOf(view: Pick<VillageViewModel, "citizens" | "tombstones">): number {
  let farthest = CASTLE_RADIUS;
  for (const c of view.citizens) farthest = Math.max(farthest, hexDistance(c.tile, CASTLE_TILE));
  for (const t of view.tombstones) farthest = Math.max(farthest, hexDistance(t.tile, CASTLE_TILE));
  return islandRadiusFor(view.citizens.length, farthest);
}

export interface CameraFit {
  /** Camera position relative to the orbit target (the island centre). */
  position: [number, number, number];
  /** Distance from the target. */
  distance: number;
  /** Island size relative to the prototype island (1 at radius 9). Scales fog and shadow bounds. */
  scale: number;
}

/** Scale of the island relative to the prototype island. */
export const islandScale = (islandRadius: number): number => Math.max(islandRadius, 1) / REFERENCE_ISLAND_RADIUS;

/**
 * Prototype camera direction, with the distance scaled by island size. Radius 9, fov 34 and a
 * wide window give exactly [0, 30, 27]. Narrow windows and other fovs move the camera back so
 * the island still fits.
 */
export function fitCamera(islandRadius: number, fovDeg = REFERENCE_FOV, aspect = REFERENCE_ASPECT): CameraFit {
  const scale = islandScale(islandRadius);
  const fovK = Math.tan((REFERENCE_FOV * Math.PI) / 360) / Math.tan((Math.max(fovDeg, 1) * Math.PI) / 360);
  const aspectK = Math.max(1, REFERENCE_ASPECT / Math.max(aspect, 0.2));
  const k = scale * fovK * aspectK;
  const [x, y, z] = REFERENCE_POSITION;
  return { position: [x * k, y * k, z * k], distance: Math.hypot(x, y, z) * k, scale };
}

/** Camera distance from a focused house or Tombstone (close enough to read the house). */
export const FOCUS_DISTANCE = 16;
/** Duration of the smooth camera move to a focused tile. */
export const FOCUS_MS = 900;

type Vec3 = readonly [number, number, number];

/**
 * Camera pose that looks at `point` from the current viewing direction, at `distance`.
 * Keeps the user's orbit angle so the move reads as a glide, not a jump to a new angle.
 */
export function focusPose(position: Vec3, target: Vec3, point: Vec3, distance = FOCUS_DISTANCE): { position: [number, number, number]; target: [number, number, number] } {
  let dx = position[0] - target[0];
  let dy = position[1] - target[1];
  let dz = position[2] - target[2];
  let len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    [dx, dy, dz] = REFERENCE_POSITION;
    len = Math.hypot(dx, dy, dz);
  }
  const k = distance / len;
  return {
    position: [point[0] + dx * k, point[1] + dy * k, point[2] + dz * k],
    target: [point[0], point[1], point[2]],
  };
}

/** Smoothstep ease for the camera glide; t is clamped to [0, 1]. */
export function easeFocus(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}
