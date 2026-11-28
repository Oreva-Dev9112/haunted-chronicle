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
