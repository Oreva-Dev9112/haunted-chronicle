import { hyp } from "./hyp";
// Pure placement helpers for the sky, bats, decor and grain. No three or React imports, so they run in node tests.
import type { Tile } from "@core/types";
import type { Ambience, CloudStyle } from "@core/view";
import { hexDistance } from "@core/layout";
import { borderOutside, edgeSegment, pathPolyline, tileWorld, type VillagePath } from "@core/scenery";

/** Axial tile width in world units (see tiles.ts: a tile is 2 wide). */
const TILE_WIDTH = 2;

/** Farthest world distance from the island centre that land can reach, for an island radius in tiles (with a hex corner). */
export function landWorldRadius(islandRadius: number): number {
  return TILE_WIDTH * Math.max(islandRadius, 1) + 1.2;
}

// ---- Clouds -------------------------------------------------------------------------------

/** 6 to 10 clouds drift over the island (8 here). */
export const CLOUD_COUNT = 8;
/** Measured kit cloud extents (models 31 and 32): half height, half depth and half width at scale 1. */
export const CLOUD_HALF_HEIGHT = 1.06;
export const CLOUD_HALF_DEPTH = 1.15;
export const CLOUD_HALF_WIDTH = 1.81;
/** Clouds may use this share of the land radius in z (lanes) and drift across the land in x. */
export const CLOUD_LANE_SPAN = 0.72;
/** Island scale used for cloud size is clamped so a huge island never gets clouds down at roof height. */
export const CLOUD_SCALE_MIN = 0.8;
export const CLOUD_SCALE_MAX = 1.8;

export interface CloudLook {
  color: string;
  opacity: number;
  /** Gap between the castle top and the lowest cloud bottom. */
  clearance: number;
  /** Extra height jitter above the lowest position. */
  heightRange: number;
  /** Cloud model scale at island scale 1. */
  size: number;
  /** Drift speed in world units per second at island scale 1. */
  speed: number;
}

/**
 * Cozy: white, a bit above the castle, slow. Cursed: dark blue-grey (never black), at least as high
 * above the castle as the cozy clouds, a little bigger, soft and partly see-through, and faster.
 */
export const CLOUD_LOOK: Record<CloudStyle, CloudLook> = {
  white: { color: "#ffffff", opacity: 0.86, clearance: 1.3, heightRange: 0.9, size: 0.72, speed: 0.32 },
  dark: { color: "#2e3a4c", opacity: 0.58, clearance: 1.6, heightRange: 0.9, size: 0.9, speed: 0.85 },
};
/** Share of the cursed cloud colour added as emissive, so night lighting and tone mapping never push them to black. */
export const CLOUD_NIGHT_EMISSIVE = 0.45;
/** Moon centre in world units (cursed only): behind the island on the left, above the cloud layer. */
export function moonPosition(islandRadius: number, scale: number): [number, number, number] {
  return [-islandRadius * 0.72, 10.5 * Math.max(scale, 0.8), -islandRadius * 0.82];
}
/** Moon disc radius in world units. */
export const moonRadius = (scale: number): number => 0.8 * scale;

export interface CloudSlot {
  /** Lane position, 0 to 1, mapped onto the z ranges that never hide the castle. */
  lane: number;
  /** Height jitter, 0 to 1. */
  lift: number;
  /** Speed jitter factor, 0.8 to 1.2. */
  speed: number;
  /** Start position along the drift, 0 to 1. */
  phase: number;
  /** Size jitter, 0.85 to 1.15. */
  size: number;
  model: number;
}

export function cloudSlots(count: number = CLOUD_COUNT): CloudSlot[] {
  let seed = 41;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    model: i % 3 ? 1 : 0,
    lane: (i + 0.2 + rand() * 0.6) / Math.max(count, 1),
    lift: rand(),
    speed: 0.8 + rand() * 0.4,
    phase: rand(),
    size: 0.85 + rand() * 0.3,
  }));
}

export interface CloudPlacement {
  x: number;
  y: number;
  z: number;
  /** Final model scale, shrinking to CLOUD_WRAP_MIN_SCALE of full size at the ends of the drift. */
  scale: number;
  /**
   * Opacity factor, 0 at the ends of the drift and 1 in the middle. The cloud fades out before the
   * wrap instead of shrinking to a point, so no tiny cloud ever shows as a dot in the sky.
   */
  fade: number;
}

/** Share of the full cloud size left at the wrap, where the cloud is already fully faded. */
export const CLOUD_WRAP_MIN_SCALE = 0.6;

export interface CloudFrame {
  /** Default camera height and depth (the camera sits at x = 0 looking at the island centre). */
  cameraY: number;
  cameraZ: number;
  castleHeight: number;
  orbHeight: number;
}

export const cloudIslandScale = (scale: number): number => Math.min(CLOUD_SCALE_MAX, Math.max(scale, CLOUD_SCALE_MIN));

/**
 * The z range a cloud centre must avoid so it never lies on a sight line from the default camera to
 * the castle or the orb. A cloud covering heights up to `top` crosses those sight lines only for
 * z from 0 (straight above the castle axis) to cameraZ * top / cameraY, widened by the castle's half
 * depth and the cloud's half depth.
 */
export function cloudKeepOut(top: number, halfDepth: number, frame: CloudFrame): [number, number] {
  const ratio = frame.cameraZ / Math.max(frame.cameraY, 1e-6);
  const castleHalf = 1.15;
  return [-castleHalf - halfDepth, ratio * top + castleHalf + halfDepth];
}

/**
 * Cloud position over the island at `t` seconds. Clouds drift along +x in lanes of fixed z that keep
 * the castle and orb in view, wrap at the island edge (shrinking there), and float a bit above the
 * castle top. With reduced motion callers pass t = 0.
 */
export function cloudPlacement(
  slot: CloudSlot,
  look: CloudLook,
  t: number,
  islandRadius: number,
  scale: number,
  frame: CloudFrame,
  out: CloudPlacement = { x: 0, y: 0, z: 0, scale: 0, fade: 0 },
): CloudPlacement {
  const k = cloudIslandScale(scale);
  const size = look.size * slot.size * k;
  const castle = Number.isFinite(frame.castleHeight) && frame.castleHeight > 0 ? frame.castleHeight : CASTLE_HEIGHT_FALLBACK;
  const y = castle + look.clearance + CLOUD_HALF_HEIGHT * size + slot.lift * look.heightRange;
  const land = landWorldRadius(islandRadius);
  const span = land * CLOUD_LANE_SPAN;
  const [lo, hi] = cloudKeepOut(y + CLOUD_HALF_HEIGHT * size, CLOUD_HALF_DEPTH * size, frame);
  // Allowed lanes: [-span, lo] behind the castle and [hi, span] in front of it, joined by length.
  const back = Math.max(0, lo + span);
  const front = Math.max(0, span - hi);
  const along = Math.min(Math.max(slot.lane, 0), 1) * (back + front);
  const z = back + front <= 0 ? -span : along <= back ? -span + along : hi + (along - back);
  const width = Math.sqrt(Math.max(land * land - z * z, (land * 0.4) ** 2));
  const travel = width * 2;
  const speed = look.speed * slot.speed * Math.max(scale, CLOUD_SCALE_MIN);
  const u = (((slot.phase * travel + speed * Math.max(t, 0)) % travel) + travel) % travel;
  const x = u - width;
  const edge = Math.min(u, travel - u) / (travel * 0.15);
  const e = Math.min(1, Math.max(0, edge));
  out.x = x;
  out.y = y;
  out.z = z;
  const fade = e * e * (3 - 2 * e);
  out.fade = fade;
  out.scale = size * (CLOUD_WRAP_MIN_SCALE + (1 - CLOUD_WRAP_MIN_SCALE) * fade);
  return out;
}

/**
 * Cozy cloud shadows are a soft, light blob drawn on the ground (clouds cast no sun shadow, so a
 * cloud can never black out a roof or a whole building). Opacity at the blob centre; it falls off
 * to 0 at the rim.
 */
export const CLOUD_SHADOW_OPACITY = 0.14;
/** Height of the blob above the grass: above the ground, paths and square, far below any roof. */
export const CLOUD_SHADOW_Y = 0.06;
/** Blob radii per unit of cloud scale (the kit clouds measure about 3.6 by 2.2). */
export const CLOUD_SHADOW_RADII: readonly [number, number] = [1.6, 1.0];

export interface CloudShadowSpot {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

/**
 * Where a cloud's soft shadow falls: the cloud centre projected along the sun direction onto the
 * blob height. `sun` is the sun position (a direction from the island centre, y > 0).
 */
export function cloudShadowSpot(c: Pick<CloudPlacement, "x" | "y" | "z" | "scale"> & { fade?: number }, sun: readonly [number, number, number], out: CloudShadowSpot = { x: 0, z: 0, rx: 0, rz: 0 }): CloudShadowSpot {
  const sy = Math.max(sun[1], 1e-3);
  const drop = Math.max(c.y - CLOUD_SHADOW_Y, 0) / sy;
  out.x = c.x - sun[0] * drop;
  out.z = c.z - sun[2] * drop;
  // The blob shrinks away with the cloud's fade, so a faded cloud leaves no shadow behind.
  const k = Math.max(c.scale, 0) * Math.min(Math.max(c.fade ?? 1, 0), 1);
  out.rx = CLOUD_SHADOW_RADII[0] * k;
  out.rz = CLOUD_SHADOW_RADII[1] * k;
  return out;
}

export interface GroundTile {
  tile: Tile;
  /** Linear RGB, 0 to 1. */
  color: readonly [number, number, number];
}

export interface GroundArrays {
  positions: Float32Array;
  colors: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/**
 * One continuous ground surface for all land tiles: a centre vertex per tile plus hex corners
 * shared by every tile that touches them (so there are no gaps, edge lines or doubled edges). The
 * centre carries the tile colour and each shared corner the mean colour of its tiles, so the subtle
 * per-tile variation blends across edges. The surface is flat at `y` with every normal up, so
 * shading is continuous too. Pointy-top hexes of circumradius `size` (corners at 30 + 60k degrees).
 */
export function groundArrays(tiles: readonly GroundTile[], size: number, y: number): GroundArrays {
  const cornerIndex = new Map<string, number>();
  const pos: number[] = [];
  const sum: number[] = [];
  const count: number[] = [];
  const idx: number[] = [];
  const vertex = (x: number, z: number, c: readonly [number, number, number]): number => {
    const i = pos.length / 3;
    pos.push(x, y, z);
    sum.push(c[0], c[1], c[2]);
    count.push(1);
    return i;
  };
  for (const g of tiles) {
    const [cx, cz] = tileWorld(g.tile);
    const centre = vertex(cx, cz, g.color);
    const ring: number[] = [];
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      const x = cx + Math.cos(a) * size;
      const z = cz - Math.sin(a) * size;
      const key = `${Math.round(x * 1000)},${Math.round(z * 1000)}`;
      let i = cornerIndex.get(key);
      if (i === undefined) {
        i = vertex(x, z, [0, 0, 0]);
        count[i] = 0;
        cornerIndex.set(key, i);
      }
      sum[i * 3] += g.color[0];
      sum[i * 3 + 1] += g.color[1];
      sum[i * 3 + 2] += g.color[2];
      count[i]! += 1;
      ring.push(i);
    }
    for (let k = 0; k < 6; k++) idx.push(centre, ring[k]!, ring[(k + 1) % 6]!);
  }
  const n = pos.length / 3;
  const colors = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = Math.max(count[i]!, 1);
    colors[i * 3] = sum[i * 3]! / c;
    colors[i * 3 + 1] = sum[i * 3 + 1]! / c;
    colors[i * 3 + 2] = sum[i * 3 + 2]! / c;
    normals[i * 3 + 1] = 1;
  }
  return { positions: new Float32Array(pos), colors, normals, indices: new Uint32Array(idx) };
}

/** Default camera frame for clouds: the fitted camera at `distance` along the prototype direction. */
export function cloudFrameFor(distance: number, castleHeight: number): CloudFrame {
  const k = distance / Math.hypot(30, 27);
  return { cameraY: 30 * k, cameraZ: 27 * k, castleHeight, orbHeight: orbHeightFor(castleHeight) };
}

// ---- Bats ---------------------------------------------------------------------------------

/** Bats never come closer than this to the camera (world units); anything nearer is pushed out. */
export const BAT_MIN_CAMERA_DISTANCE = 14;
export const BAT_SCALE = 0.55;

/** Bats circle the Castle tower (at the island centre): ring radii and heights in world units. */
export const BAT_RING_RADIUS: readonly [number, number] = [2.4, 3.1];
export const BAT_RING_HEIGHT: readonly [number, number] = [6.0, 7.2];

/**
 * Bat position: a small, high circle around the Castle tower, above the tower crows (5.2 to 5.9)
 * and the castle top (3.98). `islandRadius` and `scale` are kept for callers; the ring belongs to
 * the castle, so its size does not grow with the island. The camera exclusion is keepAwayFrom.
 */
export function batOrbitPoint(index: number, count: number, t: number, speed: number, _islandRadius: number, _scale: number): [number, number, number] {
  const phase = (index / Math.max(count, 1)) * Math.PI * 2;
  const a = phase + t * speed * (index % 2 === 0 ? 1 : 0.85);
  const radius = BAT_RING_RADIUS[0] + ((BAT_RING_RADIUS[1] - BAT_RING_RADIUS[0]) * (index % 3)) / 2;
  const y = BAT_RING_HEIGHT[0] + 0.25 + ((BAT_RING_HEIGHT[1] - BAT_RING_HEIGHT[0] - 0.5) * (index % 4)) / 3 + Math.sin(t * 0.7 + index) * 0.25;
  return [Math.cos(a) * radius, y, Math.sin(a) * radius];
}

/** Pushes `p` straight away from the camera until it is at least `minDistance` away. */
export function keepAwayFrom(p: readonly [number, number, number], cam: readonly [number, number, number], minDistance = BAT_MIN_CAMERA_DISTANCE): [number, number, number] {
  const dx = p[0] - cam[0];
  const dy = p[1] - cam[1];
  const dz = p[2] - cam[2];
  const d = hyp(dx, dy, dz);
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
/** Orb sphere radius; its ring has radius 1.5 times that and a 0.05 tube. */
export const ORB_RADIUS = 0.55;
export const ORB_RING_RADIUS = ORB_RADIUS * 1.5;
export const ORB_RING_TUBE = 0.05;
/** Farthest any part of the orb (the outer edge of its ring) reaches from the orb centre. */
export const ORB_EXTENT = ORB_RING_RADIUS + ORB_RING_TUBE;
/** Vertical float of the orb around its base height (with motion). */
export const ORB_BOB = 0.15;

// ---- Film grain ---------------------------------------------------------------------------

/** Cozy grain, lowered from 0.06 so the bright day sky stays clean. */
export const GRAIN_DAY = 0.035;
/** About a third of the day strength. */
export const GRAIN_NIGHT = GRAIN_DAY / 3;
export function grainAmountFor(ambience: Ambience): number {
  return ambience === "night" ? GRAIN_NIGHT : GRAIN_DAY;
}
/** Grain fades out over this linear-luminance range (mirrored in the GrainEffect shader), down to GRAIN_BRIGHT_FLOOR. */
export const GRAIN_LUMA_LOW = 0.35;
export const GRAIN_LUMA_HIGH = 0.55;
export const GRAIN_BRIGHT_FLOOR = 0.2;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Share of the grain kept at a linear luminance: full on the land, a fifth on the bright sky. */
export function grainMask(luma: number): number {
  return 1 - (1 - GRAIN_BRIGHT_FLOOR) * smooth(GRAIN_LUMA_LOW, GRAIN_LUMA_HIGH, luma);
}
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** Linear (Rec. 709) luminance of an sRGB "#rrggbb" colour, as the composer sees it. */
export function linearLuma(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

// ---- Ground heights -----------------------------------------------------------------------

/** Flat ground top, then the dirt paths, then the Castle square (below the castle's lowest step at 0.053). */
export const GROUND_Y = 0.012;
export const PATH_Y = 0.024;
export const SQUARE_Y = 0.036;

// ---- Cozy grass ---------------------------------------------------------------------------

/**
 * Fresh green cozy grass. The kit grass texel is #c0c537 (hue about 62, mustard under the warm sun and
 * ACES), so cozy ground uses its own untextured material with this colour per tile instead.
 */
export const COZY_GRASS = { hue: 104, saturation: 0.48, lightness: 0.41 } as const;
export const GRASS_HUE_JITTER = 4;
export const GRASS_LIGHTNESS_JITTER = 0.022;
/** Each district shifts the hue by at most this much, so districts read without hard tints. */
export const GRASS_DISTRICT_HUE = 2;

const tileHash = (q: number, r: number): number => {
  let h = (Math.imul(q, 0x27d4eb2d) ^ Math.imul(r, 0x165667b1) ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

export function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return "#" + [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, "0")).join("");
}

/** HSL of a cozy grass tile: a small seeded variation around COZY_GRASS. `districtIndex` < 0 means open land. */
export function cozyGrassHsl(tile: Tile, districtIndex = -1): { h: number; s: number; l: number } {
  const n = tileHash(tile.q, tile.r);
  const a = (n & 0xffff) / 0xffff - 0.5;
  const b = (n >>> 16) / 0xffff - 0.5;
  const district = districtIndex < 0 ? 0 : (((districtIndex * 7) % 5) / 2 - 1) * GRASS_DISTRICT_HUE;
  return {
    h: COZY_GRASS.hue + district + a * 2 * GRASS_HUE_JITTER,
    s: COZY_GRASS.saturation,
    l: COZY_GRASS.lightness + b * 2 * GRASS_LIGHTNESS_JITTER,
  };
}

export function cozyGrassColor(tile: Tile, districtIndex = -1): string {
  const { h, s, l } = cozyGrassHsl(tile, districtIndex);
  return hslToHex(h, s, l);
}

// ---- Water --------------------------------------------------------------------------------

/** Gentle shimmer: diffuse brightness varies by at most this share (mirrored in the water shader). */
export const WATER_SHIMMER_AMPLITUDE = 0.07;
/** Shimmer factor minus one at world x/z and time t (seconds). Bounded by the amplitude. */
export function waterShimmer(x: number, z: number, t: number): number {
  const s = Math.sin(x * 0.9 + t * 0.6) * Math.sin(z * 0.7 - t * 0.45) + 0.5 * Math.sin((x + z) * 1.6 + t * 0.9);
  return (WATER_SHIMMER_AMPLITUDE * s) / 1.5;
}
/** Kit water top (model 1, measured). */
export const WATER_TOP_Y = -0.2;
/** Light shoreline band: colour, width out from the land edge and peak opacity. */
export const SHORE_COLOR = "#d6f1ee";
export const SHORE_WIDTH = 0.7;
export const SHORE_OPACITY = 0.55;

// ---- Ribbons (paths and shoreline) --------------------------------------------------------

type P2 = readonly [number, number];
export interface RibbonArrays {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

/** Joins strips of left/right point pairs into one triangle list. u is 0 on the left and 1 on the right. */
export function ribbonArrays(strips: readonly { left: readonly P2[]; right: readonly P2[]; y: number; closed?: boolean }[]): RibbonArrays {
  let vertexCount = 0;
  let indexCount = 0;
  for (const s of strips) {
    vertexCount += s.left.length * 2;
    indexCount += (s.left.length - 1 + (s.closed ? 1 : 0)) * 6;
  }
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(Math.max(indexCount, 0));
  let v = 0;
  let i = 0;
  for (const s of strips) {
    const base = v;
    const n = s.left.length;
    let along = 0;
    for (let k = 0; k < n; k++) {
      if (k > 0) along += hyp(s.left[k]![0] - s.left[k - 1]![0], s.left[k]![1] - s.left[k - 1]![1]);
      for (const [side, p] of [[0, s.left[k]!], [1, s.right[k]!]] as const) {
        positions[v * 3] = p[0];
        positions[v * 3 + 1] = s.y;
        positions[v * 3 + 2] = p[1];
        uvs[v * 2] = side;
        uvs[v * 2 + 1] = along;
        v++;
      }
    }
    const quads = n - 1 + (s.closed ? 1 : 0);
    for (let k = 0; k < quads; k++) {
      const a = base + k * 2;
      const b = base + ((k + 1) % n) * 2;
      indices.set([a, b, a + 1, a + 1, b, b + 1], i);
      i += 6;
    }
  }
  return { positions, uvs, indices };
}

/** Left and right edges of a centred strip along a polyline, half width `half` (optionally varying). */
export function stripAround(line: readonly P2[], half: (index: number) => number): { left: P2[]; right: P2[] } {
  const left: P2[] = [];
  const right: P2[] = [];
  for (let k = 0; k < line.length; k++) {
    const a = line[Math.max(k - 1, 0)]!;
    const b = line[Math.min(k + 1, line.length - 1)]!;
    const len = hyp(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    const h = half(k);
    const p = line[k]!;
    left.push([p[0] + nx * h, p[1] + nz * h]);
    right.push([p[0] - nx * h, p[1] - nz * h]);
  }
  return { left, right };
}

// ---- Faces --------------------------------------------------------------------------------

/** Lowest house in the kit (the well, model 19, measured 0.83 high). Homes are 0.93 and 1.28 high. */
export const MIN_HOUSE_HEIGHT = 0.83;
/** A face is never taller than this share of a house. */
export const FACE_MAX_HOUSE_FRACTION = 0.4;
/** Largest face height in world units (a villager's face is 0.6 of its height; see walking.ts). */
export const FACE_SIZE = 0.27;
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
/** Freed lantern pools stay this small (world units), however big the district, so no warm haze covers the island. */
export const FREED_POOL_MAX = 3.2;
export function glowLightFor(kind: "sick" | "freed", radius: number): GlowLight {
  const height = kind === "sick" ? 3.6 : 3.0;
  const requested = kind === "sick" ? 30 : 5;
  return {
    height,
    intensity: cappedGlowIntensity(requested, height),
    distance: kind === "sick" ? Math.max(radius, 2.4) + 3 : Math.min(Math.max(radius, 2.4), FREED_POOL_MAX) + 0.6,
    decay: GLOW_DECAY,
  };
}
/** Ground glow disc radius: a sick district's disc covers it; a freed one is a small, bounded pool. */
export const glowDiscRadius = (kind: "sick" | "freed", radius: number): number =>
  kind === "sick" ? radius : Math.min(radius * 0.6, FREED_POOL_MAX * 0.75);

// ---- Paths and shoreline geometry ---------------------------------------------------------

/** Path half widths wobble by at most this share along the path, so edges look worn rather than ruled. */
export const PATH_WIDTH_WOBBLE = 0.18;

/** One merged triangle list for every lane and road, at PATH_Y. u runs across the path (0 to 1). */
export function pathRibbonArrays(paths: readonly VillagePath[]): RibbonArrays {
  return ribbonArrays(
    paths.map((path) => {
      const line = pathPolyline(path);
      const phase = (path.from.q * 1.7 + path.from.r * 2.3) % (Math.PI * 2);
      return { ...stripAround(line, (k) => (path.width / 2) * (1 + PATH_WIDTH_WOBBLE * Math.sin(k * 1.9 + phase))), y: PATH_Y };
    }),
  );
}

/**
 * The land outline (outer edges of the ring at `islandRadius` that face the water), as one closed loop
 * of world x/z corners in walking order.
 */
export function shorelineLoop(islandRadius: number): [number, number][] {
  const R = Math.max(1, Math.floor(islandRadius));
  const centre = { q: 0, r: 0 };
  const segments: [[number, number], [number, number]][] = [];
  for (let q = -R; q <= R; q++)
    for (let r = -R; r <= R; r++) {
      const tile = { q, r };
      if (hexDistance(tile, centre) !== R) continue;
      for (let edge = 0; edge < 6; edge++) {
        if (hexDistance(borderOutside({ tile, edge }), centre) > R) segments.push(edgeSegment(tile, edge));
      }
    }
  const ck = (p: readonly [number, number]) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
  const byCorner = new Map<string, number[]>();
  segments.forEach(([a, b], i) => {
    for (const c of [ck(a), ck(b)]) byCorner.set(c, [...(byCorner.get(c) ?? []), i]);
  });
  if (segments.length === 0) return [];
  const used = new Set<number>([0]);
  const loop: [number, number][] = [segments[0]![0], segments[0]![1]];
  let corner = ck(segments[0]![1]);
  for (;;) {
    const next = byCorner.get(corner)?.find((j) => !used.has(j));
    if (next === undefined) break;
    used.add(next);
    const [a, b] = segments[next]!;
    const far = ck(a) === corner ? b : a;
    corner = ck(far);
    if (corner === ck(loop[0]!)) break;
    loop.push(far);
  }
  return loop;
}

/** A soft band just outside the land outline: u is 0 at the land edge and 1 at SHORE_WIDTH out. */
export function shorelineArrays(islandRadius: number, y = WATER_TOP_Y + 0.012): RibbonArrays {
  const loop = shorelineLoop(islandRadius);
  if (loop.length < 3) return ribbonArrays([]);
  const outer = loop.map(([x, z]): [number, number] => {
    const d = hyp(x, z) || 1;
    return [x + (x / d) * SHORE_WIDTH, z + (z / d) * SHORE_WIDTH];
  });
  return ribbonArrays([{ left: loop, right: outer, y, closed: true }]);
}
