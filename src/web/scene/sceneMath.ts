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
