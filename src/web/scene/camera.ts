import { hyp } from "./hyp";
import { CASTLE_MODEL } from "@core/kit";
import { CASTLE_RADIUS, CASTLE_TILE, hexDistance } from "@core/layout";
import { islandRadiusFor, tileWorld } from "@core/scenery";
import type { CitizenView, VillageViewModel } from "@core/view";
import { footprintOf, heightOf, houseModels } from "./walking";
import { CASTLE_HEIGHT_FALLBACK, ORB_BOB, ORB_EXTENT, orbHeightFor } from "./sceneMath";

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
  return { position: [x * k, y * k, z * k], distance: hyp(x, y, z) * k, scale };
}

// ---- Orbit target limit ---------------------------------------------------------------------
/** World units per tile (neighbouring tiles are 2 apart, see tileWorld). */
const TILE_WORLD = 2;
/** The orbit target may leave the island by this many tiles. */
export const TARGET_MARGIN_TILES = 2;
/** Largest ground distance of the orbit target from the island centre, for an island of `islandRadius` tiles. */
export const targetLimitRadius = (islandRadius: number): number => (islandRadius + TARGET_MARGIN_TILES) * TILE_WORLD;

/**
 * How far to move the orbit target so it lies within `maxRadius` of `centre` on the ground (x and z only).
 * Writes the correction into `out` (all zero when already inside) and returns it. Allocation-free.
 */
export function clampTarget(
  target: { x: number; z: number },
  centre: { x: number; z: number },
  maxRadius: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const dx = target.x - centre.x;
  const dz = target.z - centre.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  out.y = 0;
  if (d <= maxRadius || d === 0) {
    out.x = 0;
    out.z = 0;
  } else {
    const k = maxRadius / d - 1;
    out.x = dx * k;
    out.z = dz * k;
  }
  return out;
}

const clampCentre = { x: 0, z: 0 };
const clampDelta = { x: 0, y: 0, z: 0 };
/** Pulls `target` back inside the limit and moves `camera` by the same vector, so the view does not turn. Returns true when it moved. */
export function applyTargetClamp(
  target: { x: number; z: number },
  camera: { x: number; z: number },
  cx: number,
  cz: number,
  maxRadius: number,
): boolean {
  clampCentre.x = cx;
  clampCentre.z = cz;
  clampTarget(target, clampCentre, maxRadius, clampDelta);
  if (clampDelta.x === 0 && clampDelta.z === 0) return false;
  target.x += clampDelta.x;
  target.z += clampDelta.z;
  camera.x += clampDelta.x;
  camera.z += clampDelta.z;
  return true;
}

// ---- Near limits ----------------------------------------------------------------------------

/** Camera near plane (the Canvas camera). */
export const CAMERA_NEAR = 0.5;
/** Room kept between the camera and any model, beyond the near plane. */
const CAMERA_PAD = CAMERA_NEAR + 0.35;
/**
 * Closest orbit distance: with the target on the ground at the castle (the tallest model), every
 * camera position this far away is outside the castle's bounding sphere plus the near plane.
 */
export const MIN_CAMERA_DISTANCE = hyp(heightOf(CASTLE_MODEL), footprintOf(CASTLE_MODEL)) + CAMERA_PAD;
/** Steepest orbit angle from straight down: the camera stays well above the grass. */
export const MAX_POLAR_ANGLE = 1.36;
/** Lowest camera height above the ground plane. */
export const MIN_CAMERA_HEIGHT = CAMERA_NEAR + 0.3;

/** A model the camera keeps out of: an upright cylinder at x/z with radius r and height h. */
export interface CameraObstacle {
  x: number;
  z: number;
  r: number;
  h: number;
}

/** The castle and every house of the view, as cylinders from the measured kit sizes. */
export function cameraObstacles(citizens: readonly Pick<CitizenView, "path" | "seed" | "houseModel" | "districtId" | "houseState" | "tile">[]): CameraObstacle[] {
  const [cx, cz] = tileWorld(CASTLE_TILE);
  const out: CameraObstacle[] = [{ x: cx, z: cz, r: footprintOf(CASTLE_MODEL), h: heightOf(CASTLE_MODEL) }];
  const models = houseModels(citizens);
  for (const c of citizens) {
    const [x, z] = tileWorld(c.tile);
    const m = models.get(c.path)!;
    out.push({ x, z, r: footprintOf(m), h: heightOf(m) });
  }
  return out;
}

/**
 * Camera position moved up just enough to stay above the ground and out of every model (plus the
 * near plane). Pure; returns the same values when the position is already clear.
 */
export function keepCameraClear(position: Vec3, obstacles: readonly CameraObstacle[]): [number, number, number] {
  let y = Math.max(position[1], MIN_CAMERA_HEIGHT);
  for (const o of obstacles) {
    if (hyp(position[0] - o.x, position[2] - o.z) < o.r + CAMERA_PAD && y < o.h + CAMERA_PAD) y = o.h + CAMERA_PAD;
  }
  return [position[0], y, position[2]];
}

// ---- Chronicler orb keep-out ----------------------------------------------------------------

/**
 * The orb's angular size (its ring's full width) is kept at or below this share of the vertical
 * fov, under the 35% bound with some room.
 */
export const ORB_SCREEN_SHARE = 0.32;

/** Sphere the camera stays outside of, around the Chronicler orb above the castle. */
export interface OrbKeepOut {
  x: number;
  y: number;
  z: number;
  r: number;
}

/**
 * Keep-out radius for a camera with this vertical fov: the distance at which the orb's full extent
 * spans ORB_SCREEN_SHARE of the fov, plus the orb's float (it bobs up and down by ORB_BOB).
 */
export function orbKeepOutRadius(fovDeg = REFERENCE_FOV): number {
  const half = (ORB_SCREEN_SHARE * Math.max(fovDeg, 1) * Math.PI) / 360;
  return ORB_EXTENT / Math.sin(half) + ORB_BOB;
}

/** The orb's keep-out sphere for an orb at `orbHeight` above the castle. Applied in both views (the same limits whether or not the orb is drawn). */
export function orbKeepOut(orbHeight = orbHeightFor(CASTLE_HEIGHT_FALLBACK), fovDeg = REFERENCE_FOV): OrbKeepOut {
  const [x, z] = tileWorld(CASTLE_TILE);
  return { x, y: orbHeight, z, r: orbKeepOutRadius(fovDeg) };
}

/**
 * The keep-out sphere around the orb wherever it is now (task 23.24: the orb roams, so the sphere moves with it).
 * Writes into `out` (the camera guard reuses one object every frame) and returns it.
 */
export function orbKeepOutAt(x: number, y: number, z: number, r: number, out: OrbKeepOut = { x: 0, y: 0, z: 0, r: 0 }): OrbKeepOut {
  out.x = x;
  out.y = y;
  out.z = z;
  out.r = r;
  return out;
}

/** Angular size (radians) of the orb's full extent seen from `position`, for an orb centre at `centre`. */
export function orbAngularSize(position: Vec3, centre: Vec3): number {
  const d = hyp(position[0] - centre[0], position[1] - centre[1], position[2] - centre[2]);
  return d <= ORB_EXTENT ? Math.PI : 2 * Math.asin(ORB_EXTENT / d);
}

/**
 * Camera position moved out of the orb's keep-out sphere: straight away from the orb centre when
 * the camera is level with or above it, else sideways at the same height (so it never sinks
 * toward the grass). Pure; unchanged when already outside.
 */
export function keepCameraOffOrb(position: Vec3, orb: OrbKeepOut): [number, number, number] {
  const dx = position[0] - orb.x;
  const dy = position[1] - orb.y;
  const dz = position[2] - orb.z;
  const r = orb.r * (1 + 1e-9);
  if (dx * dx + dy * dy + dz * dz >= orb.r * orb.r) return [position[0], position[1], position[2]];
  if (dy >= 0) {
    const d = hyp(dx, dy, dz);
    if (d < 1e-9) return [orb.x, orb.y + r, orb.z];
    return [orb.x + (dx / d) * r, orb.y + (dy / d) * r, orb.z + (dz / d) * r];
  }
  const flat = hyp(dx, dz);
  const need = Math.sqrt(r * r - dy * dy);
  const [ux, uz] = flat > 1e-9 ? [dx / flat, dz / flat] : [0, 1];
  return [orb.x + ux * need, position[1], orb.z + uz * need];
}

/**
 * The full camera guard: above the grass, out of every model (plus the near plane) and outside the
 * orb's keep-out sphere. Lifting out of a house can bring the camera back toward the orb's height,
 * so the two steps repeat until both hold. Pure.
 */
export function guardCamera(position: Vec3, obstacles: readonly CameraObstacle[], orb: OrbKeepOut | null): [number, number, number] {
  let p = keepCameraClear(position, obstacles);
  if (!orb) return p;
  for (let i = 0; i < 16; i++) {
    const q = keepCameraOffOrb(p, orb);
    const next = keepCameraClear(q, obstacles);
    if (next[0] === p[0] && next[1] === p[1] && next[2] === p[2]) return p;
    p = next;
  }
  return p;
}

// ---- Default framing and the title ----------------------------------------------------------

/**
 * Bottom edge of the tallest title box in CSS pixels from the top of the window: the welcome
 * title, subtitle and wrapped intro line, stacked under the button bar on narrow windows, plus a gap.
 */
export const TITLE_BOTTOM_PX = 250;
/** Castle top is never placed below this share of the window height (it stays well on screen). */
const CASTLE_LOWEST = 0.6;

/** Screen y (CSS px from the top) of a world point for a camera at `position` looking at `target`. */
export function screenY(position: Vec3, target: Vec3, point: Vec3, fovDeg: number, viewportH: number): number {
  const f = norm(sub(target, position));
  const right = norm(cross(f, [0, 1, 0]));
  const up = cross(right, f);
  const v = sub(point, position);
  const depth = dot(v, f);
  const ndc = dot(v, up) / depth / Math.tan((fovDeg * Math.PI) / 360);
  return ((1 - ndc) / 2) * viewportH;
}

export interface CameraFraming extends CameraFit {
  /** Orbit target: the island centre, pushed back a little when needed so the castle clears the title. */
  target: [number, number, number];
}

/**
 * Default (fitted) camera: fitCamera's direction and distance, with the camera and target slid
 * back along the view's ground direction just far enough that the castle top projects below the
 * title box. The castle stays in the upper middle of the window.
 */
export function defaultFraming(islandRadius: number, fovDeg = REFERENCE_FOV, aspect = REFERENCE_ASPECT, viewportH = 900, castleHeight = heightOf(CASTLE_MODEL)): CameraFraming {
  const fit = fitCamera(islandRadius, fovDeg, aspect);
  const top: Vec3 = [0, castleHeight, 0];
  const at = (shift: number) => {
    const target: Vec3 = [0, 0, -shift];
    const position: Vec3 = [fit.position[0], fit.position[1], fit.position[2] - shift];
    return { target, position, y: screenY(position, target, top, fovDeg, viewportH) };
  };
  const want = Math.min(TITLE_BOTTOM_PX, viewportH * CASTLE_LOWEST);
  let shift = 0;
  if (at(0).y < want) {
    let lo = 0;
    let hi = fit.distance;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid).y < want) lo = mid;
      else hi = mid;
    }
    shift = hi;
  }
  const f = at(shift);
  return { ...fit, position: [...f.position], target: [...f.target] };
}

type V = readonly [number, number, number];
const sub = (a: V, b: V): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): [number, number, number] => {
  const l = hyp(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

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
  let len = hyp(dx, dy, dz);
  if (len < 1e-6) {
    [dx, dy, dz] = REFERENCE_POSITION;
    len = hyp(dx, dy, dz);
  }
  const k = Math.max(distance, MIN_CAMERA_DISTANCE) / len;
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
