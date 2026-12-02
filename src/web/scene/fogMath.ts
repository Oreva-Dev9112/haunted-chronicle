// Pure placement and drift of the cursed low ground fog (tasks 23.17, 23.18): soft upright puffs no taller
// than a door, thickest on the island's outer ring, pooling along the lanes and at lane junctions, thin at
// the centre so houses and faces stay readable, creeping slowly downwind. No three, React or clock.
import type { QualityTier } from "../state/quality";
import { hash01 } from "./lifeMath";
import { MIN_HOUSE_HEIGHT } from "./sceneMath";
import type { Wind } from "./wind";

/**
 * Puffs per tier (one instanced draw call): low is a third of high. Each is one billboard of a few
 * triangles, so even the high count is cheap.
 */
export const FOG_PUFFS: Readonly<Record<QualityTier, number>> = { high: 300, medium: 180, low: 100, off: 60 };

/**
 * Top of the fog above the ground. The smallest house is MIN_HOUSE_HEIGHT (0.83) high and its door and
 * window sills sit well below its roof (windows are drawn 0.62 up), so the fog stays under every roof. Task 23.19: lowered 0.8 -> 0.5 so it does not veil Citizen faces.
 */
export const FOG_TOP = 0.5;
if (FOG_TOP >= MIN_HOUSE_HEIGHT) throw new Error("fog must stay under the lowest roof");

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** Fog density 0.1..1 at `r01` (distance from the centre over the island radius) before lanes. Never decreasing: thickest at the rim. */
export const edgeFogDensity = (r01: number): number => 0.1 + 0.9 * smooth((r01 - 0.3) / 0.7);

/** Highest density near the centre (r01 -> 0). It rises to 1 by r01 = 0.45, so the middle of the village never gets thick fog. */
export const centreFogCap = (r01: number): number => 0.22 + 0.78 * smooth((r01 - 0.1) / 0.35);

/** Lane centre lines as flat segments [ax, az, bx, bz, ...] and junction points [x, z, ...] (the polyline ends). */
export interface FogLanes {
  segments: readonly number[];
  junctions: readonly number[];
}
export const NO_LANES: FogLanes = { segments: [], junctions: [] };
/** Distance (world units) over which lane pooling fades out, and the extra pooling at a junction. */
export const LANE_FOG_WIDTH = 0.85;
export const LANE_FOG_BOOST = 0.5;
export const JUNCTION_FOG_WIDTH = 1.1;
export const JUNCTION_FOG_BOOST = 0.3;

/** Flat segment and junction lists from path centre lines (world x/z). */
export function fogLanesFrom(lines: readonly (readonly (readonly [number, number])[])[]): FogLanes {
  const segments: number[] = [];
  const junctions: number[] = [];
  for (const line of lines) {
    if (line.length === 0) continue;
    junctions.push(line[0]![0], line[0]![1], line[line.length - 1]![0], line[line.length - 1]![1]);
    for (let i = 1; i < line.length; i++) segments.push(line[i - 1]![0], line[i - 1]![1], line[i]![0], line[i]![1]);
  }
  return { segments, junctions };
}

function distToSegments(x: number, z: number, s: readonly number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < s.length; i += 4) {
    const ax = s[i]!, az = s[i + 1]!;
    const dx = s[i + 2]! - ax, dz = s[i + 3]! - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best) best = d;
  }
  return best;
}
function distToPoints(x: number, z: number, p: readonly number[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < p.length; i += 2) best = Math.min(best, Math.hypot(x - p[i]!, z - p[i + 1]!));
  return best;
}

/**
 * Fog density 0..1 at a ground point: the rim profile, plus pooling along lanes and at junctions, never
 * above the centre cap. `landRadius` is the island radius in world units.
 */
export function fogDensityAt(x: number, z: number, landRadius: number, lanes: FogLanes = NO_LANES): number {
  const r01 = Math.hypot(x, z) / Math.max(landRadius, 1e-6);
  let d = edgeFogDensity(r01);
  const dl = distToSegments(x, z, lanes.segments);
  if (dl < Infinity) d += LANE_FOG_BOOST * Math.exp(-((dl / LANE_FOG_WIDTH) ** 2));
  const dj = distToPoints(x, z, lanes.junctions);
  if (dj < Infinity) d += JUNCTION_FOG_BOOST * Math.exp(-((dj / JUNCTION_FOG_WIDTH) ** 2));
  return clamp01(Math.min(d, centreFogCap(r01)));
}

export interface FogPuff {
  /** Rest position on the ground plane. */
  x: number;
  z: number;
  r01: number;
  /** Fog density at the rest position (0..1). */
  density: number;
  /** Width of the billboard in world units. */
  width: number;
  /** Height of the billboard and its centre above the ground; y + height / 2 <= FOG_TOP. */
  height: number;
  y: number;
  phase: number;
  /** Distance this puff creeps downwind over a cycle; FOG_TRAVEL when absent. Grave mist stays close to its stones. */
  travel?: number;
}

/**
 * Exactly `count` puffs over a disc of `landRadius` (world units), placed by rejection sampling against
 * fogDensityAt: the rim and the lanes get more of them, the centre few. Deterministic.
 */
export function fogPuffs(count: number, landRadius: number, lanes: FogLanes = NO_LANES): FogPuff[] {
  const out: FogPuff[] = [];
  const limit = Math.max(count, 1) * 400;
  for (let i = 0; i < limit && out.length < count; i++) {
    const r01 = 1.05 * Math.sqrt(hash01(i, 41));
    const a = hash01(i, 42) * Math.PI * 2;
    const x = Math.cos(a) * r01 * landRadius;
    const z = Math.sin(a) * r01 * landRadius;
    const density = fogDensityAt(x, z, landRadius, lanes);
    if (hash01(i, 43) >= density) continue;
    const height = 0.26 + 0.2 * hash01(i, 44);
    out.push({
      x,
      z,
      r01,
      density,
      width: 2.4 + 1.8 * hash01(i, 45) + 0.8 * density,
      height,
      y: 0.03 + height / 2,
      phase: hash01(i, 46),
    });
  }
  return out;
}

/** Distance a puff creeps downwind before it fades and starts over (small, so lane pools stay on their lanes), and the seconds per cycle. */
export const FOG_TRAVEL = 2.4;
export const FOG_CYCLE_S = 60;
export interface FogPose {
  x: number;
  z: number;
  /** Size multiplier 0.35..1: grows in and out at the ends of its creep. */
  scale: number;
}
/** Drift of one puff at `tS` seconds along the wind (leaning a little further downwind in a gust). Writes into `out`. */
export function fogPose(p: FogPuff, tS: number, wind: Pick<Wind, "dirX" | "dirZ" | "strength">, out: FogPose): FogPose {
  // A fixed creep rate (a rate that follows the wind would jump the phase as the gusts change); the gust
  // only leans the whole puff further downwind, smoothly. Under reduced motion the caller passes tS = 0 and strength 0.
  const f = (p.phase + tS / FOG_CYCLE_S) % 1;
  const along = (f - 0.5) * (p.travel ?? FOG_TRAVEL) + wind.strength * 0.4 * ((p.travel ?? FOG_TRAVEL) / FOG_TRAVEL);
  out.x = p.x + wind.dirX * along;
  out.z = p.z + wind.dirZ * along;
  out.scale = 0.35 + 0.65 * Math.sin(Math.PI * f);
  return out;
}

// ---- Mist over the graves (task 23.27) -----------------------------------------------------------

/** Most extra puffs the graves add to the fog (one more slice of the same draw call; scaled with the quality share). */
export const GRAVE_MIST_CAP = 24;
/** Puffs per grave. */
export const GRAVE_MIST_PER_GRAVE = 2;
/** A stone or a secret grave: where the mist lies. */
export interface MistAnchor {
  x: number;
  z: number;
  seed: number;
}
/**
 * Thin mist hugging the stones: low, small puffs a little around each anchor, at most `max` (GRAVE_MIST_CAP) in all and
 * GRAVE_MIST_PER_GRAVE per grave, in anchor order. They creep much less than the fog (`travel`). Deterministic.
 */
export function graveMistPuffs(anchors: readonly MistAnchor[], landRadius: number, max: number = GRAVE_MIST_CAP): FogPuff[] {
  const out: FogPuff[] = [];
  const cap = Math.max(0, Math.min(GRAVE_MIST_CAP, Math.floor(max)));
  for (let i = 0; i < anchors.length && out.length < cap; i++) {
    const a = anchors[i]!;
    for (let j = 0; j < GRAVE_MIST_PER_GRAVE && out.length < cap; j++) {
      const k = (a.seed | 0) + j * 977;
      const ang = hash01(k, 61) * Math.PI * 2;
      const off = 0.15 + 0.4 * hash01(k, 62);
      const x = a.x + Math.cos(ang) * off;
      const z = a.z + Math.sin(ang) * off;
      const height = 0.14 + 0.08 * hash01(k, 63);
      out.push({
        x,
        z,
        r01: Math.hypot(x, z) / Math.max(landRadius, 1e-6),
        density: 0.5,
        width: 1.3 + 0.7 * hash01(k, 64),
        height,
        y: 0.02 + height / 2,
        phase: hash01(k, 65),
        travel: 0.5,
      });
    }
  }
  return out;
}

// ---- Soft puffs (task 23.19) ----------------------------------------------------------------

/** Puffs fade out as the camera gets close: invisible within FOG_NEAR_START units, full beyond FOG_NEAR_END. */
export const FOG_NEAR_START = 2;
export const FOG_NEAR_END = 7;
export function fogNearFade(distance: number): number {
  const t = clamp01((distance - FOG_NEAR_START) / (FOG_NEAR_END - FOG_NEAR_START));
  return t * t * (3 - 2 * t);
}

/** Peak alpha of one puff at its centre (was 0.55 * 0.85 = 0.4675). Lower, so overlap builds the mist. */
export const FOG_PUFF_PEAK_ALPHA = 0.26;

/**
 * Alpha profile of a puff, 1 at the centre (`r` = 0) falling to 0 at the rim (`r` = 1) like a gaussian with a
 * smooth window: decreasing everywhere and its slope is 0 at the rim, so there is no visible edge.
 */
export function puffProfile(r: number): number {
  if (!(r < 1)) return 0;
  const q = Math.max(0, r);
  const w = 1 - q * q;
  return w * w * Math.exp(-2.2 * q * q);
}

/** Vertical weight of a puff texture: 1 at the bottom (v = 0), 0.45 at the top (v = 1), so mist thins upward. */
export function puffVertical(v: number): number {
  const t = clamp01(v);
  return 1 - 0.55 * (t * t * (3 - 2 * t));
}
