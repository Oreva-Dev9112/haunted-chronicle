// Pure placement helpers for the sky, bats, decor and grain. No three or React imports, so they run in node tests.
import type { Tile } from "@core/types";
import type { Ambience } from "@core/view";

/** Axial tile width in world units (see tiles.ts: a tile is 2 wide). */
const TILE_WIDTH = 2;

/** Farthest world distance from the island centre that land can reach, for an island radius in tiles (with a hex corner). */
export function landWorldRadius(islandRadius: number): number {
  return TILE_WIDTH * Math.max(islandRadius, 1) + 1.2;
}

// ---- Clouds -------------------------------------------------------------------------------

export interface CloudSlot {
  /** Extra ring distance beyond the minimum, 0 to 1. */
  ring: number;
  /** Height jitter, 0 to 1. */
  lift: number;
  /** Angular speed in radians per second (always positive, slow). */
  speed: number;
  /** Size jitter, 0 to 1. */
  size: number;
  model: number;
}

/**
 * Clouds drift on a ring at 0.82 to 1.02 of the land radius. The default camera frames the island
 * edge to edge, so a ring outside the land would project off screen; this ring shows at the sides and top.
 */
export const CLOUD_RING_INNER = 0.82;
export const CLOUD_RING_BAND = 0.2;
/** Cloud height range. The castle is about 4 high, so clouds stay well above it. */
export const CLOUD_MIN_HEIGHT = 6;
export const CLOUD_HEIGHT_RANGE = 2.5;
/** Cloud scale: about half of the previous 1.1 to 1.9. */
export const CLOUD_MIN_SCALE = 0.55;
export const CLOUD_SCALE_RANGE = 0.4;
export const CLOUD_OPACITY = { day: 0.7, night: 0.75 } as const;

export function cloudSlots(count: number): CloudSlot[] {
  let seed = 41;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    model: i % 3 ? 1 : 0,
    ring: rand(),
    lift: rand(),
    speed: 0.012 + rand() * 0.014,
    size: rand(),
  }));
}

export interface CloudPlacement {
  x: number;
  y: number;
  z: number;
  /** Distance from the island centre in the x/z plane. */
  radius: number;
  angle: number;
}

/**
 * Cloud position on a ring around the island edge. Clouds spread evenly in angle, then drift slowly
 * around the island at `t` seconds. `scale` is the island scale factor (1 at radius 9).
 */
export function cloudPlacement(slot: CloudSlot, index: number, count: number, t: number, islandRadius: number, scale: number): CloudPlacement {
  const radius = landWorldRadius(islandRadius) * (CLOUD_RING_INNER + slot.ring * CLOUD_RING_BAND);
  const angle = (index / Math.max(count, 1)) * Math.PI * 2 + slot.speed * t;
  const y = (CLOUD_MIN_HEIGHT + slot.lift * CLOUD_HEIGHT_RANGE) * Math.max(scale, 0.8);
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius, radius, angle };
}

export function cloudScale(slot: CloudSlot, scale: number): number {
  return (CLOUD_MIN_SCALE + slot.size * CLOUD_SCALE_RANGE) * Math.max(scale, 0.8);
}

// ---- Bats ---------------------------------------------------------------------------------

/** Bats never come closer than this to the camera (world units); anything nearer is pushed out. */
export const BAT_MIN_CAMERA_DISTANCE = 14;
export const BAT_SCALE = 0.55;

/** Half-width in radians of the arc the bats sweep, centred on the back of the island (away from the camera, which sits at +z). */
export const BAT_SWEEP = 1.9;

/**
 * Bat position: a sweep back and forth along the far half of a ring just inside the island edge,
 * high up. The near (camera) side of the island is never visited.
 */
export function batOrbitPoint(index: number, count: number, t: number, speed: number, islandRadius: number, scale: number): [number, number, number] {
  const phase = (index / Math.max(count, 1)) * Math.PI * 2;
  const a = -Math.PI / 2 + BAT_SWEEP * Math.sin(phase + t * speed);
  const radius = landWorldRadius(islandRadius) * (0.7 + 0.08 * (index % 3));
  const y = (9 + (index % 4) * 0.8) * Math.max(scale, 0.8) + Math.sin(t * 0.7 + index) * 0.4;
  return [Math.cos(a) * radius, y, Math.sin(a) * radius];
}

/** Pushes `p` straight away from the camera until it is at least `minDistance` away. */
export function keepAwayFrom(p: readonly [number, number, number], cam: readonly [number, number, number], minDistance = BAT_MIN_CAMERA_DISTANCE): [number, number, number] {
  const dx = p[0] - cam[0];
  const dy = p[1] - cam[1];
  const dz = p[2] - cam[2];
  const d = Math.hypot(dx, dy, dz);
  if (d >= minDistance) return [p[0], p[1], p[2]];
  if (d < 1e-6) return [cam[0], cam[1] + minDistance, cam[2]];
  const k = minDistance / d;
  return [cam[0] + dx * k, cam[1] + dy * k, cam[2] + dz * k];
}

// ---- Decor --------------------------------------------------------------------------------

/** Scale of each decor kind. A house is 0.9 to 1.3 high; these end up about 0.4 high. */
export const DECOR_SCALE = { lantern: 0.4, jackOLantern: 0.3, candles: 0.5 } as const;
/** Offsets from a house tile centre: doorstep (front, +z) and two tile corners. */
export const DECOR_OFFSETS: readonly (readonly [number, number])[] = [
  [0.45, 0.62],
  [-0.5, 0.55],
  [0.55, -0.15],
];
export const MAX_DECOR_PER_DISTRICT = 3;

export interface DecorSpot {
  tile: Tile;
  dx: number;
  dz: number;
}

/** Picks up to three of the district's house tiles (spread across the list) and gives each a doorstep or corner offset. */
export function decorSpots(houseTiles: readonly Tile[]): DecorSpot[] {
  const n = houseTiles.length;
  if (n === 0) return [];
  const count = Math.min(MAX_DECOR_PER_DISTRICT, n);
  const out: DecorSpot[] = [];
  for (let i = 0; i < count; i++) {
    const tile = houseTiles[Math.floor(((i + 0.5) * n) / count)]!;
    const [dx, dz] = DECOR_OFFSETS[i % DECOR_OFFSETS.length]!;
    out.push({ tile, dx, dz });
  }
  return out;
}

// ---- Chronicler orb -----------------------------------------------------------------------

/** Castle height in the kit (model 22, measured). Used until the kit is loaded or when it fails. */
export const CASTLE_HEIGHT_FALLBACK = 3.98;
/** The orb floats this many castle heights above the ground. */
export const ORB_CASTLE_HEIGHTS = 2;
export function orbHeightFor(castleHeight: number): number {
  const h = Number.isFinite(castleHeight) && castleHeight > 0 ? castleHeight : CASTLE_HEIGHT_FALLBACK;
  return h * ORB_CASTLE_HEIGHTS;
}

// ---- Film grain ---------------------------------------------------------------------------

export const GRAIN_DAY = 0.06;
/** About a third of the day strength. */
export const GRAIN_NIGHT = 0.02;
export function grainAmountFor(ambience: Ambience): number {
  return ambience === "night" ? GRAIN_NIGHT : GRAIN_DAY;
}

// ---- Faces --------------------------------------------------------------------------------

/** Lowest house in the kit (the well, model 19, measured 0.83 high). Homes are 0.93 and 1.28 high. */
export const MIN_HOUSE_HEIGHT = 0.83;
/** A face is never taller than this share of a house. */
export const FACE_MAX_HOUSE_FRACTION = 0.4;
/** Face height in world units (sprites shrink with distance, so this is the true size). */
export const FACE_SIZE = 0.3;
/** Hover or select grows the face by this factor, still within the cap. */
export const FACE_ACTIVE_SCALE = 1.1;
/** Gap between the ground and the bottom of the face. */
export const FACE_LIFT = 0.05;
/** Front (+z) extent of every normal house and landmark model (lumber mill, model 16, measured). */
export const HOUSE_FRONT_MAX_Z = 0.73;
/** Front extent of the scaffolding model (23), which is deeper than the houses. */
export const SCAFFOLD_FRONT_MAX_Z = 1.02;

/** Face offset from its house tile centre: beside the door, in front of the house's front wall. */
export function faceOffsetFor(houseState: string): [number, number] {
  return houseState === "scaffold" ? [0.35, 1.2] : [0.35, 0.95];
}

/**
 * A camera-facing sprite leans back toward the house by sin(pitch) of its half height, where pitch
 * is how far the camera looks down (0 = level, PI/2 = straight down). Returns the z of its top edge
 * relative to the tile centre, so callers can check it never enters the house.
 */
export function faceTopZ(offsetZ: number, size: number, pitch: number): number {
  return offsetZ - (size / 2) * Math.sin(Math.min(Math.max(pitch, 0), Math.PI / 2));
}

// ---- Tilt-shift ---------------------------------------------------------------------------

/** Gentle tilt-shift blur at the fitted default distance (and farther). */
export const TILT_BLUR_WIDE = 0.055;
/** Blur when zoomed in close: visually negligible, while keeping the effect stable. */
export const TILT_BLUR_CLOSE = 0.002;
/** The sharp horizontal band occupies roughly the central 70% of the frame. */
export const TILT_FOCUS_AREA = 0.42;
export const TILT_FEATHER = 0.07;
/** Distance ratio (camera distance / fitted distance) at and below which the close blur applies. */
export const TILT_CLOSE_RATIO = 0.35;

/** Tilt-shift blur for a camera distance, relative to the fitted default distance. Smooth and monotonic. */
export function tiltShiftBlurFor(cameraDistance: number, fittedDistance: number): number {
  if (!Number.isFinite(cameraDistance) || !Number.isFinite(fittedDistance) || fittedDistance <= 0) return TILT_BLUR_WIDE;
  const r = cameraDistance / fittedDistance;
  const t = Math.min(1, Math.max(0, (r - TILT_CLOSE_RATIO) / (1 - TILT_CLOSE_RATIO)));
  const s = t * t * (3 - 2 * t);
  return TILT_BLUR_CLOSE + (TILT_BLUR_WIDE - TILT_BLUR_CLOSE) * s;
}

// ---- District glow lights -----------------------------------------------------------------

/** Tallest house a glow light can sit over (the watchtower, model 14, measured 2.19 high). */
export const TALLEST_HOUSE_HEIGHT = 2.19;
/** Most light (intensity / distance^decay) a glow may put on the nearest roof, about the night moonlight (2.8). */
export const MAX_GLOW_IRRADIANCE = 3;
export const GLOW_DECAY = 2;

export interface GlowLight {
  height: number;
  intensity: number;
  /** Cut-off distance, so the light falls to zero just past the district. */
  distance: number;
  decay: number;
}

/** Highest intensity whose light on the nearest roof stays within MAX_GLOW_IRRADIANCE. */
export function cappedGlowIntensity(requested: number, lightHeight: number, roofHeight = TALLEST_HOUSE_HEIGHT, decay = GLOW_DECAY): number {
  if (!Number.isFinite(requested) || requested <= 0) return 0;
  const gap = Math.max(lightHeight - roofHeight, 0.25);
  return Math.min(requested, MAX_GLOW_IRRADIANCE * gap ** decay);
}

/** Point light over a sick (red) or freed (warm) district of the given world radius. */
export function glowLightFor(kind: "sick" | "freed", radius: number): GlowLight {
  const height = kind === "sick" ? 3.6 : 3.4;
  const requested = kind === "sick" ? 30 : 8;
  return {
    height,
    intensity: cappedGlowIntensity(requested, height),
    distance: Math.max(radius, 2.4) + (kind === "sick" ? 3 : 1.5),
    decay: GLOW_DECAY,
  };
}
