import { hyp } from "./hyp";
// Pure movement for walking Citizens. No three or React imports, so it runs in node tests.
// Time is always passed in (ms); equal inputs give equal outputs.
import type { Tile } from "@core/types";
import type { CitizenView, DistrictView, VillageViewModel } from "@core/view";
import type { HouseState } from "@core/view";
import { CASTLE_MODEL, KIT, modelFor } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import { deriveVillagePaths, pathPolyline, tileWorld, type VillagePath } from "@core/scenery";
import type { QualityTier } from "../state/quality";
import { MIN_HOUSE_HEIGHT, PATH_Y, decorSpots } from "./sceneMath";

type P2 = readonly [number, number];

// ---- Villager size ------------------------------------------------------------------------

/** Villager (body + face) height stays within 40% to 55% of the lowest house. */
export const VILLAGER_MIN_HEIGHT = 0.4 * MIN_HOUSE_HEIGHT + 0.005;
export const VILLAGER_MAX_HEIGHT = 0.54 * MIN_HOUSE_HEIGHT;
/** Villager height per world unit of fitted camera distance, so far cameras get slightly bigger villagers. */
export const VILLAGER_PER_DISTANCE = 0.0105;

/** Villager height for the fitted (default wide view) camera distance. */
export function villagerHeight(fitDistance: number): number {
  const h = Number.isFinite(fitDistance) ? fitDistance * VILLAGER_PER_DISTANCE : VILLAGER_MAX_HEIGHT;
  return Math.min(VILLAGER_MAX_HEIGHT, Math.max(VILLAGER_MIN_HEIGHT, h));
}

export interface VillagerLayout {
  height: number;
  /** Horizontal radius of the round body. */
  bodyRadius: number;
  /** Vertical half height of the body; it sits on the ground, centred at bodyY, and is the whole villager. */
  bodyHalfHeight: number;
  bodyY: number;
  /** Size of the face marks (eyes, mouth, blush), drawn on the body surface toward the camera (facePlacement). */
  faceSize: number;
}

/** Body radius as a share of its height: 0.5, so the round body is as wide as it is tall. */
export const BEAN_RADIUS = 0.5;

export function villagerLayout(height: number): VillagerLayout {
  return {
    height,
    bodyRadius: BEAN_RADIUS * height,
    bodyHalfHeight: 0.5 * height,
    bodyY: 0.5 * height,
    faceSize: 0.42 * height,
  };
}

/** Profile steps (bottom pole to top pole) and radial segments of the body's LatheGeometry. */
export const BODY_PROFILE_STEPS = 24;
export const BODY_RADIAL_SEGMENTS = 32;

/**
 * Round body outline as [radius, y] points from the bottom pole to the top pole, for a body of height
 * 1 and widest radius 1 (scaled per instance by bodyRadius and height): a circle,
 * radius(t) = sqrt(1 - (2t - 1)^2). It is 0 only at the exact poles (t = 0 and t = 1), where the
 * outline meets the axis with a vertical tangent, so the ends close round, without a point.
 * Pure, for the LatheGeometry in Citizen.tsx.
 */
export function beanProfile(steps = BODY_PROFILE_STEPS): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 bottom, 1 top
    const u = 2 * t - 1;
    out.push([i === 0 || i === steps ? 0 : Math.sqrt(Math.max(0, 1 - u * u)), t]);
  }
  return out;
}

/**
 * Outward unit normal of the unit body (x^2 + z^2 + (2y - 1)^2 = 1, height 1, radius 1) at a point on
 * it, written into out. Exactly straight down and up at the poles, so the ends shade smoothly.
 */
export function bodyNormal(x: number, y: number, z: number, out: [number, number, number]): [number, number, number] {
  const nx = x;
  const ny = 2 * (2 * y - 1);
  const nz = z;
  const len = hyp(nx, ny, nz) || 1;
  out[0] = nx / len;
  out[1] = ny / len;
  out[2] = nz / len;
  return out;
}

// ---- Face on the body surface -------------------------------------------------------------

/** The face tilts up at most this far above horizontal (radians, 35 degrees). */
export const FACE_MAX_TILT = (35 * Math.PI) / 180;
/** The face sits this far out along its direction, as a share of the body radius there. */
export const FACE_SURFACE_OUT = 1.01;

/** One citizen body as drawn: centre, semi-axes (with squash and stretch) and orientation (heading, then roll about the local forward axis). */
export interface BodyFrame {
  x: number;
  y: number;
  z: number;
  /** Horizontal semi-axis (bodyRadius * scale * scaleXZ). */
  radius: number;
  /** Vertical semi-axis (half the height * scale * scaleY). */
  halfHeight: number;
  heading: number;
  roll: number;
}

export interface FaceSpot {
  x: number;
  y: number;
  z: number;
  /** Elevation of the face direction above horizontal (radians), at most FACE_MAX_TILT. */
  tilt: number;
  /** Distance from the body centre to the surface in the face direction. */
  surface: number;
}

export const newFaceSpot = (): FaceSpot => ({ x: 0, y: 0, z: 0, tilt: 0, surface: 0 });

/** Distance from the centre of a body to its surface along the world unit direction (ux, uy, uz). */
export function bodySurfaceDistance(body: BodyFrame, ux: number, uy: number, uz: number): number {
  // Into the body frame: undo the heading (about y), then the roll (about the local forward z axis).
  const ch = Math.cos(body.heading);
  const sh = Math.sin(body.heading);
  const lx = ux * ch - uz * sh;
  const lz = ux * sh + uz * ch;
  const cs = Math.cos(body.roll);
  const ss = Math.sin(body.roll);
  const rx = lx * cs + uy * ss;
  const ry = -lx * ss + uy * cs;
  const a = Math.max(body.radius, 1e-9);
  const b = Math.max(body.halfHeight, 1e-9);
  return 1 / Math.sqrt((rx / a) ** 2 + (ry / b) ** 2 + (lz / a) ** 2);
}

/**
 * Where the face goes: from the body centre toward the camera, with the elevation clamped to at
 * most FACE_MAX_TILT above horizontal (and as far below), at FACE_SURFACE_OUT times the body's real
 * radius in that direction (squash, stretch and roll included). `glance` turns the direction
 * sideways by that many radians (head turns); the face stays on the surface. A camera straight above
 * uses the body's heading. Pure and allocation-free.
 */
export function facePlacement(body: BodyFrame, camera: { readonly x: number; readonly y: number; readonly z: number }, out: FaceSpot, glance = 0): FaceSpot {
  const dx = camera.x - body.x;
  const dy = camera.y - body.y;
  const dz = camera.z - body.z;
  const flat = hyp(dx, dz);
  const azimuth = (flat > 1e-9 ? Math.atan2(dx, dz) : body.heading) + glance;
  const tilt = Math.min(FACE_MAX_TILT, Math.max(-FACE_MAX_TILT, Math.atan2(dy, flat)));
  const ce = Math.cos(tilt);
  const ux = ce * Math.sin(azimuth);
  const uy = Math.sin(tilt);
  const uz = ce * Math.cos(azimuth);
  const surface = bodySurfaceDistance(body, ux, uy, uz);
  const r = surface * FACE_SURFACE_OUT;
  out.x = body.x + ux * r;
  out.y = body.y + uy * r;
  out.z = body.z + uz * r;
  out.tilt = tilt;
  out.surface = surface;
  return out;
}

/** Citizens walk on every tier; only reduced motion stands them still. */
export function citizensWalk(_tier: QualityTier, reducedMotion: boolean): boolean {
  return !reducedMotion;
}

// ---- Polylines ----------------------------------------------------------------------------

export interface Line {
  x: number[];
  z: number[];
  /** Distance along the line at each point. */
  cum: number[];
  length: number;
}

export function makeLine(points: readonly P2[]): Line {
  const line: Line = { x: [], z: [], cum: [], length: 0 };
  for (const [x, z] of points) {
    const n = line.x.length;
    if (n > 0 && hyp(x - line.x[n - 1]!, z - line.z[n - 1]!) < 1e-6) continue;
    line.length += n > 0 ? hyp(x - line.x[n - 1]!, z - line.z[n - 1]!) : 0;
    line.x.push(x);
    line.z.push(z);
    line.cum.push(line.length);
  }
  return line;
}

export function linePoints(line: Line): [number, number][] {
  return line.x.map((x, i) => [x, line.z[i]!]);
}

const reverseLine = (line: Line): Line => makeLine(linePoints(line).reverse());

interface Sample {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

/** Point and direction at distance `s` along the line (clamped). No allocation. */
function sampleLine(line: Line, s: number, out: Sample): Sample {
  const n = line.x.length;
  if (n === 1 || line.length <= 0) {
    out.x = line.x[0] ?? 0;
    out.z = line.z[0] ?? 0;
    out.dx = 0;
    out.dz = 1;
    return out;
  }
  const d = Math.min(Math.max(s, 0), line.length);
  let i = 1;
  while (i < n - 1 && line.cum[i]! < d) i++;
  const seg = line.cum[i]! - line.cum[i - 1]!;
  const t = seg > 0 ? (d - line.cum[i - 1]!) / seg : 0;
  const ax = line.x[i - 1]!;
  const az = line.z[i - 1]!;
  out.dx = line.x[i]! - ax;
  out.dz = line.z[i]! - az;
  out.x = ax + out.dx * t;
  out.z = az + out.dz * t;
  return out;
}

/** The part of a line from distance a to b. */
function subLine(line: Line, a: number, b: number): Line {
  const pts: [number, number][] = [];
  const s: Sample = { x: 0, z: 0, dx: 0, dz: 0 };
  sampleLine(line, a, s);
  pts.push([s.x, s.z]);
  for (let i = 0; i < line.x.length; i++) if (line.cum[i]! > a && line.cum[i]! < b) pts.push([line.x[i]!, line.z[i]!]);
  sampleLine(line, b, s);
  pts.push([s.x, s.z]);
  return makeLine(pts);
}

function densify(points: readonly P2[], step = 0.08): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (i > 0) {
      const a = points[i - 1]!;
      const n = Math.max(1, Math.ceil(hyp(p[0] - a[0], p[1] - a[1]) / step));
      for (let k = 1; k < n; k++) out.push([a[0] + ((p[0] - a[0]) * k) / n, a[1] + ((p[1] - a[1]) * k) / n]);
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

// ---- Walk network -------------------------------------------------------------------------

// ---- House footprints ---------------------------------------------------------------------

/**
 * XZ footprint radius of each house model: the farthest point of the model above the ground from
 * its origin, measured from public/models/kit.glb and rounded up (tests/web/walking.test.ts re-measures it).
 * Houses stand unrotated at their tile centre, so this circle contains every wall.
 */
export const MODEL_FOOTPRINT: Readonly<Record<number, number>> = {
  ...Object.fromEntries(Array.from({ length: KIT.HOME_A_LAST - KIT.HOME_A_FIRST + 1 }, (_, i) => [KIT.HOME_A_FIRST + i, 0.56])),
  ...Object.fromEntries(Array.from({ length: KIT.HOME_B_LAST - KIT.HOME_B_FIRST + 1 }, (_, i) => [KIT.HOME_B_FIRST + i, 0.63])),
  [KIT.WATCHTOWER]: 0.58,
  [KIT.BLACKSMITH]: 0.81,
  [KIT.LUMBER_MILL]: 0.79,
  [KIT.MARKET]: 1.06,
  [KIT.TAVERN]: 0.77,
  [KIT.WELL]: 0.45,
  [KIT.WINDMILL]: 0.63,
  [KIT.CHURCH]: 0.75,
  [KIT.CASTLE]: 1.13,
  [KIT.SCAFFOLDING]: 1.12,
  [KIT.HALF_BUILT_A]: 0.59,
  [KIT.HALF_BUILT_B]: 0.73,
  [KIT.DESTROYED]: 0.84,
};

/** Height of each house model (top of the model above its base), measured from kit.glb and rounded up. */
export const MODEL_HEIGHT: Readonly<Record<number, number>> = {
  ...Object.fromEntries(Array.from({ length: KIT.HOME_A_LAST - KIT.HOME_A_FIRST + 1 }, (_, i) => [KIT.HOME_A_FIRST + i, 0.94])),
  ...Object.fromEntries(Array.from({ length: KIT.HOME_B_LAST - KIT.HOME_B_FIRST + 1 }, (_, i) => [KIT.HOME_B_FIRST + i, 1.29])),
  [KIT.WATCHTOWER]: 2.2,
  [KIT.BLACKSMITH]: 0.99,
  [KIT.LUMBER_MILL]: 1.71,
  [KIT.MARKET]: 0.99,
  [KIT.TAVERN]: 1.41,
  [KIT.WELL]: 0.84,
  [KIT.WINDMILL]: 1.47,
  [KIT.CHURCH]: 1.66,
  [KIT.CASTLE]: 3.99,
  [KIT.SCAFFOLDING]: 1.31,
  [KIT.HALF_BUILT_A]: 0.29,
  [KIT.HALF_BUILT_B]: 0.64,
  [KIT.DESTROYED]: 0.99,
};
export const heightOf = (model: number): number => MODEL_HEIGHT[model] ?? MODEL_HEIGHT[KIT.CASTLE]!;
const LARGEST_FOOTPRINT = Math.max(...Object.values(MODEL_FOOTPRINT));
export const footprintOf = (model: number): number => MODEL_FOOTPRINT[model] ?? LARGEST_FOOTPRINT;

/** Widest villager body (at the largest villager height). */
export const WALKER_RADIUS = villagerLayout(VILLAGER_MAX_HEIGHT).bodyRadius;
/** Extra gap between a walking body and a house footprint. */
export const WALK_MARGIN = 0.05;
/** No walked point comes closer than this to the centre of a house with this model. */
export const keepOutOf = (model: number): number => footprintOf(model) + WALKER_RADIUS + WALK_MARGIN;

/** Kit model of a house state other than "normal" (same choice as HouseStates.modelForHouseState). */
function stateModel(state: HouseState, seed: number): number | null {
  if (state === "scaffold") return KIT.SCAFFOLDING;
  if (state === "halfBuilt") return seed % 2 === 0 ? KIT.HALF_BUILT_A : KIT.HALF_BUILT_B;
  if (state === "broken") return KIT.DESTROYED;
  return null;
}

/** Kit model of every citizen's house (as Houses and HouseStates draw it), by path. */
export function houseModels(citizens: readonly Pick<CitizenView, "path" | "seed" | "houseModel" | "districtId" | "houseState">[]): Map<string, number> {
  const byDistrict = new Map<string, { path: string; seed: number }[]>();
  for (const c of citizens) byDistrict.set(c.districtId, [...(byDistrict.get(c.districtId) ?? []), { path: c.path, seed: c.seed }]);
  const out = new Map<string, number>();
  for (const c of citizens) {
    const model = stateModel(c.houseState ?? "normal", c.seed) ?? modelFor(c.districtId, c, byDistrict.get(c.districtId) ?? []);
    out.set(c.path, model);
  }
  return out;
}

/** A house (or the castle) that walkers keep out of: no walked point is closer than `keep` to its centre. */
export interface Obstacle {
  tile: string;
  x: number;
  z: number;
  keep: number;
}

/** Castle and every house of the view as obstacles. */
export function houseObstacles(citizens: readonly Pick<CitizenView, "path" | "seed" | "houseModel" | "districtId" | "houseState" | "tile">[]): Obstacle[] {
  const models = houseModels(citizens);
  const [cx, cz] = tileWorld(CASTLE_TILE);
  const out: Obstacle[] = [{ tile: tileKey(CASTLE_TILE), x: cx, z: cz, keep: keepOutOf(CASTLE_MODEL) }];
  for (const c of citizens) {
    const [x, z] = tileWorld(c.tile);
    out.push({ tile: tileKey(c.tile), x, z, keep: keepOutOf(models.get(c.path)!) });
  }
  return out;
}

/** Longest stretch of a lane walked on one stroll. */
export const MAX_LANE_STROLL = 1.8;
const ARC_STEP = Math.PI / 16;
/** Doors face the default camera (+z): the door spot is on the house's ring, straight in front. */
export const DOOR_ANGLE = Math.PI / 2;

const tileKey = (t: Tile): string => `${t.q},${t.r}`;

/** World x/z back to the nearest axial tile (inverse of tileWorld, with cube rounding). */
export function worldToTile(x: number, z: number): Tile {
  const r = z / Math.sqrt(3);
  const q = x / 2 - r / 2;
  const y = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const ry = Math.round(y);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const dy = Math.abs(ry - y);
  if (dq > dr && dq > dy) rq = -rr - ry;
  else if (dr > dy) rr = -rq - ry;
  return { q: rq + 0, r: rr + 0 };
}

interface Exit {
  /** Neighbour house key, or null for a short spur along the district road. */
  to: string | null;
  /** Angle on this house's ring where the lane leaves it. */
  angle: number;
  /** Angle on the neighbour's ring where the lane arrives. */
  toAngle: number;
  /** Clear lane points from this ring to the neighbour's ring. */
  points: [number, number][];
}

interface HouseNode {
  centre: [number, number];
  /** Radius of the ring the citizen walks around its house: just outside the house's keep-out circle. */
  ring: number;
  exits: Exit[];
}

export interface DistrictGraph {
  districtId: string;
  houses: Map<string, HouseNode>;
  tiles: Set<string>;
  /** Every house of the village and the castle. */
  obstacles: readonly Obstacle[];
}

const angleOf = (p: P2, c: P2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);

/** True when `p` keeps out of every house and the castle. */
export function clearOf(p: P2, obstacles: readonly Obstacle[]): boolean {
  for (const o of obstacles) if (hyp(p[0] - o.x, p[1] - o.z) < o.keep - 1e-9) return false;
  return true;
}

/** Ring a citizen walks around a house: its own keep-out circle plus a hair, so ring chords stay clear too. */
const ringOf = (keep: number): number => keep + 0.02;

/** Walkable lanes of one district: each lane's points between the two house rings, if all clear and inside the district. */
export function districtGraph(districtId: string, tiles: readonly Tile[], paths: readonly VillagePath[], obstacles: readonly Obstacle[]): DistrictGraph {
  const tileSet = new Set(tiles.map(tileKey));
  const keeps = new Map(obstacles.map((o) => [o.tile, o.keep]));
  const houses = new Map<string, HouseNode>();
  for (const t of tiles) houses.set(tileKey(t), { centre: tileWorld(t), ring: ringOf(keeps.get(tileKey(t)) ?? keepOutOf(-1)), exits: [] });
  const inside = (p: P2): boolean => tileSet.has(tileKey(worldToTile(p[0], p[1])));
  for (const path of paths) {
    if (path.districtId !== districtId) continue;
    const a = houses.get(tileKey(path.from));
    if (!a) continue;
    const pts = densify(pathPolyline(path));
    const i = pts.findIndex((p) => hyp(p[0] - a.centre[0], p[1] - a.centre[1]) >= a.ring);
    if (i < 0) continue;
    if (path.kind === "lane") {
      const b = houses.get(tileKey(path.to));
      if (!b) continue;
      let j = pts.length - 1;
      while (j >= 0 && hyp(pts[j]![0] - b.centre[0], pts[j]![1] - b.centre[1]) < b.ring) j--;
      if (j < i) continue;
      const seg = pts.slice(i, j + 1);
      if (!seg.every((p) => clearOf(p, obstacles) && inside(p))) continue;
      const end = seg[seg.length - 1]!;
      a.exits.push({ to: tileKey(path.to), angle: angleOf(seg[0]!, a.centre), toAngle: angleOf(end, b.centre), points: seg });
      b.exits.push({ to: tileKey(path.from), angle: angleOf(end, b.centre), toAngle: angleOf(seg[0]!, a.centre), points: [...seg].reverse() });
    } else {
      const seg: [number, number][] = [];
      let walked = 0;
      for (let k = i; k < pts.length; k++) {
        const p = pts[k]!;
        if (!clearOf(p, obstacles) || !inside(p)) break;
        if (seg.length > 0) walked += hyp(p[0] - seg[seg.length - 1]![0], p[1] - seg[seg.length - 1]![1]);
        if (walked > MAX_LANE_STROLL) break;
        seg.push(p);
      }
      if (walked >= 0.3) a.exits.push({ to: null, angle: angleOf(seg[0]!, a.centre), toAngle: 0, points: seg });
    }
  }
  for (const h of houses.values()) h.exits.sort((x, y) => x.angle - y.angle || (x.to ?? "").localeCompare(y.to ?? ""));
  return { districtId, houses, tiles: tileSet, obstacles };
}

/** Ring points from angle a0 to a1 (excluding a0), the short way unless `turn` (signed radians) is given. */
function arc(centre: P2, radius: number, a0: number, a1: number, turn?: number): [number, number][] {
  let d = turn ?? Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
  if (turn === undefined && Math.abs(d) < 1e-9) d = 0;
  const n = Math.max(1, Math.ceil(Math.abs(d) / ARC_STEP));
  const out: [number, number][] = [];
  for (let k = 1; k <= n; k++) {
    const a = a0 + (d * k) / n;
    out.push([centre[0] + Math.cos(a) * radius, centre[1] + Math.sin(a) * radius]);
  }
  return out;
}

/** A clear way round a ring from a0 to a1: the short way if clear, else the long way, else null. */
function clearArc(centre: P2, radius: number, a0: number, a1: number, obstacles: readonly Obstacle[]): [number, number][] | null {
  const short = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
  for (const turn of [short, short - Math.sign(short || 1) * Math.PI * 2]) {
    const pts = arc(centre, radius, a0, a1, turn);
    if (pts.every((p) => clearOf(p, obstacles))) return pts;
  }
  return null;
}

/** The clear start of a run of points (up to the first one that enters a house). */
function clearPrefix(points: readonly P2[], obstacles: readonly Obstacle[]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of points) {
    if (!clearOf(p, obstacles)) break;
    out.push([p[0], p[1]]);
  }
  return out;
}

/** Door spot of a house: on its ring, straight in front if clear, else the nearest clear angle. */
function doorOf(centre: P2, radius: number, obstacles: readonly Obstacle[]): { door: [number, number]; angle: number; onRing: boolean } {
  // Hemmed in on the ring by bigger neighbours: step outward to the nearest clear spot (and stay there).
  for (let step = 0; step <= 25; step++) {
    const r = radius + step * 0.1;
    const at = (a: number): [number, number] => [centre[0] + Math.cos(a) * r, centre[1] + Math.sin(a) * r];
    for (let k = 0; k <= 24; k++)
      for (const s of k === 0 ? [1] : [1, -1]) {
        const a = DOOR_ANGLE + (s * k * Math.PI) / 24;
        if (clearOf(at(a), obstacles)) return { door: at(a), angle: a, onRing: step === 0 };
      }
  }
  return { door: [centre[0], centre[1] + radius], angle: DOOR_ANGLE, onRing: true };
}

function capLine(points: readonly P2[], max: number): [number, number][] {
  const out: [number, number][] = [];
  let walked = 0;
  for (const p of points) {
    if (out.length > 0) {
      const q = out[out.length - 1]!;
      const step = hyp(p[0] - q[0], p[1] - q[1]);
      if (walked + step > max) break;
      walked += step;
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

// ---- Routes and the stroll timeline -------------------------------------------------------

/** Walk speed range in world units per second; sick citizens limp at a fraction of their own speed. */
export const WALK_SPEED_MIN = 0.28;
export const WALK_SPEED_MAX = 0.46;
export const SICK_SPEED_FACTOR = 0.42;
/** Scurrying home into a Dark district, and trotting to a lantern. */
export const SCURRY_SPEED = 0.7;
export const TROT_SPEED = 0.85;
/** Fade in or out at the door. */
export const DOOR_FADE_MS = 700;
/** How long Freed citizens bounce around the lantern. */
export const GATHER_MS = 5000;
export const GATHER_RADIUS = 0.42;
export const SHIVER_AMPLITUDE = 0.018;
export const WALK_BOB = 0.03;
export const GATHER_HOP = 0.08;
/** Distance of one step; steps per second follow the walking speed. */
export const STRIDE = 0.14;
/** A half turn (pi) takes this long, so a turn is at most pi / 0.8 = 3.9 rad/s. */
const TURN_SECONDS = 0.8;
/** The turnaround at a pause starts this long before the citizen stops. */
const PRE_TURN = 0.2;
/** Heading looks this far ahead along the line, so citizens start turning shortly before a corner. */
const LOOK_AHEAD = 0.12;

// ---- Easing, gait and turning (pure; all time is passed in) -------------------------------

/** Starts and stops ramp the speed up or down over this long (smoothstep velocity). */
export const EASE_SECONDS = 0.32;
/** Turning is never faster than this (rad/s). */
export const MAX_TURN_RATE = 4;
/** Sideways roll per step (radians at full walking speed). */
export const SWAY_ROLL = 0.06;
/** Squash at landing (scaleY 1 - SQUASH) and stretch in the air (scaleY 1 + STRETCH), at full walking speed. */
export const SQUASH = 0.08;
export const STRETCH = 0.04;
/** Widest the body gets when squashed (scaleXZ at the deepest squash). */
export const SQUASH_WIDEST = 1 / Math.sqrt(1 - SQUASH);

/** Real seconds for a walk of T seconds at steady speed, plus the eased start and stop. */
export const easedDuration = (T: number): number => (T > 0 ? T + EASE_SECONDS : 0);

const rampArea = (u: number): number => u * u * u - (u * u * u * u) / 2;
const rampRate = (u: number): number => u * u * (3 - 2 * u);

/**
 * Walk time covered after `e` real seconds of an eased walk of `T` steady seconds (0 to T over
 * easedDuration(T)). Its rate (easedRate) rises from 0 to 1 by smoothstep, holds, and falls back to 0,
 * so speed never jumps. Short walks peak below full speed.
 */
export function easedTime(T: number, e: number): number {
  const D = easedDuration(T);
  if (D <= 0 || e <= 0) return 0;
  if (e >= D) return T;
  const r = Math.min(EASE_SECONDS, D / 2);
  const vp = T / (D - r);
  if (e < r) return vp * r * rampArea(e / r);
  if (e <= D - r) return vp * (r / 2 + (e - r));
  return T - vp * r * rampArea((D - e) / r);
}

/** Rate of easedTime (0 at rest, 1 at full walking speed). */
export function easedRate(T: number, e: number): number {
  const D = easedDuration(T);
  if (D <= 0 || e <= 0 || e >= D) return 0;
  const r = Math.min(EASE_SECONDS, D / 2);
  const vp = T / (D - r);
  if (e < r) return vp * rampRate(e / r);
  if (e <= D - r) return vp;
  return vp * rampRate((D - e) / r);
}

/** Shortest signed angle from a to b, in (-pi, pi]. */
export const angleDelta = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** Heading after turning from `current` toward `target` for dt seconds, the short way, at most maxRate rad/s. */
export function turnToward(current: number, target: number, dt: number, maxRate = MAX_TURN_RATE): number {
  const d = angleDelta(current, target);
  const step = Math.max(0, maxRate * dt);
  const h = current + Math.min(Math.max(d, -step), step);
  return Math.atan2(Math.sin(h), Math.cos(h));
}

export interface GaitShape {
  /** Lift above the ground from the step bounce. */
  bob: number;
  /** Sideways roll (radians). */
  sway: number;
  scaleY: number;
  /** Horizontal scale, 1 / sqrt(scaleY): the volume stays the same. */
  scaleXZ: number;
}

export const newGaitShape = (): GaitShape => ({ bob: 0, sway: 0, scaleY: 1, scaleXZ: 1 });

/**
 * Bounce, sway, squash and stretch of one step. `stride` is the step phase (pi per step), `gait` the
 * walking speed as a share of full speed (0 standing, 1 full). Standing still or reduced motion: none.
 */
export function gaitShape(stride: number, gait: number, limp: boolean, reducedMotion: boolean, out: GaitShape = newGaitShape()): GaitShape {
  const g = reducedMotion || !(gait > 0) ? 0 : Math.min(gait, 1);
  if (g === 0) {
    out.bob = 0;
    out.sway = 0;
    out.scaleY = 1;
    out.scaleXZ = 1;
    return out;
  }
  const air = Math.abs(Math.sin(stride));
  const odd = ((Math.floor(stride / Math.PI) % 2) + 2) % 2 === 1;
  out.bob = air * WALK_BOB * g * (limp && odd ? 0.35 : 1);
  out.sway = Math.sin(stride) * SWAY_ROLL * g;
  const land = (1 - air) * (1 - air);
  out.scaleY = 1 + g * (STRETCH * air - SQUASH * land);
  out.scaleXZ = 1 / Math.sqrt(out.scaleY);
  return out;
}

export interface CitizenRoute {
  seed: number;
  centre: [number, number];
  door: [number, number];
  doorAngle: number;
  /** Radius of the ring the door and the house loops sit on. */
  ring: number;
  /** Strolls: each starts at the door and ends at a spot near the house. */
  out: Line[];
  back: Line[];
  /** Per stroll index: pause at the spot and at the door (seconds). */
  spotPause: number[];
  doorPause: number[];
  speed: number;
  /** Length of one full round of every stroll (seconds), and this citizen's offset into it. */
  period: number;
  phase: number;
  /** Seeded offset of the step phase, so neighbours do not bounce in step. */
  stepPhase: number;
}

function hash01(seed: number, salt: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Strolls of one citizen: out along each walkable lane of its house, and two loops around its own ring. */
export function citizenRoute(citizen: Pick<CitizenView, "tile" | "seed">, graph: DistrictGraph): CitizenRoute {
  const centre = tileWorld(citizen.tile);
  const node = graph.houses.get(tileKey(citizen.tile));
  const ring = node?.ring ?? ringOf(keepOutOf(-1));
  const obstacles = graph.obstacles;
  const { door, angle: doorAngle, onRing } = doorOf(centre, ring, obstacles);
  const strolls: [number, number][][] = [];
  for (const exit of onRing ? (node?.exits ?? []) : []) {
    const around = clearArc(centre, ring, doorAngle, exit.angle, obstacles);
    if (around) strolls.push([door, ...around, ...capLine(exit.points, MAX_LANE_STROLL)]);
  }
  // Loops round the own ring, cut short where a neighbour's house is in the way.
  for (const turn of onRing ? [2.2, -2.0] : []) {
    const loop = clearPrefix(arc(centre, ring, doorAngle, doorAngle, turn), obstacles);
    if (loop.length >= 3) strolls.push([door, ...loop]);
  }
  if (strolls.length === 0) strolls.push([door]);
  const seed = citizen.seed;
  // A seeded rotation of the order, so neighbours do not take the same stroll first.
  const start = Math.floor(hash01(seed, 7) * strolls.length);
  const ordered = strolls.map((_, k) => strolls[(k + start) % strolls.length]!);
  const out = ordered.map(makeLine);
  const back = out.map(reverseLine);
  const speed = WALK_SPEED_MIN + (WALK_SPEED_MAX - WALK_SPEED_MIN) * hash01(seed, 1);
  const spotPause = out.map((_, k) => 0.9 + 1.9 * hash01(seed, 10 + k));
  const doorPause = out.map((_, k) => 0.7 + 2.3 * hash01(seed, 40 + k));
  let period = 0;
  out.forEach((l, k) => (period += 2 * easedDuration(l.length / speed) + spotPause[k]! + doorPause[k]!));
  return { seed, centre, door, doorAngle, ring, out, back, spotPause, doorPause, speed, period, phase: hash01(seed, 3) * period, stepPhase: hash01(seed, 5) * Math.PI };
}

type Segment = "out" | "spot" | "back" | "door";
interface TimelinePoint {
  k: number;
  seg: Segment;
  /** Seconds into the segment. */
  local: number;
  /** Seconds left in the segment. */
  left: number;
}

const SEGMENTS: readonly Segment[] = ["out", "spot", "back", "door"];
/** Duration (seconds) of segment `i` (0 out, 1 spot, 2 back, 3 door) of stroll `k`. */
const segmentSeconds = (route: CitizenRoute, k: number, walk: number, i: number): number =>
  i === 0 || i === 2 ? walk : i === 1 ? route.spotPause[k]! : route.doorPause[k]!;
function timelineAt(route: CitizenRoute, tMs: number, out: TimelinePoint): TimelinePoint {
  let u = (((tMs / 1000 + route.phase) % route.period) + route.period) % route.period;
  for (let k = 0; k < route.out.length; k++) {
    const walk = easedDuration(route.out[k]!.length / route.speed);
    for (let i = 0; i < 4; i++) {
      const d = segmentSeconds(route, k, walk, i);
      if (u < d || (k === route.out.length - 1 && i === 3)) {
        out.k = k;
        out.seg = SEGMENTS[i]!;
        out.local = u;
        out.left = Math.max(0, d - u);
        return out;
      }
      u -= d;
    }
  }
  out.k = 0;
  out.seg = "door";
  out.local = 0;
  out.left = 0;
  return out;
}
/** First moment at or after `tMs` when the stroll timeline is at the door. */
function nextDoorMs(route: CitizenRoute, tMs: number): number {
  const p = timelineAt(route, tMs, scratchNextDoor);
  if (p.seg === "door") return tMs;
  const walk = easedDuration(route.out[p.k]!.length / route.speed);
  const rest = p.seg === "out" ? p.left + route.spotPause[p.k]! + walk : p.seg === "spot" ? p.left + walk : p.left;
  return tMs + rest * 1000;
}

// ---- Moods and motion state ---------------------------------------------------------------

export type CitizenMood = "stroll" | "huddle" | "sick";

/** Movement mood from the view model: Sick limps home, Dark huddles at the door, everyone else strolls. */
export function citizenMood(citizen: Pick<CitizenView, "face">, district: Pick<DistrictView, "dark"> | undefined): CitizenMood {
  if (citizen.face === "sick") return "sick";
  if (district?.dark) return "huddle";
  return "stroll";
}

export interface GatherPlan {
  /** From the door to the citizen's place by the lantern. */
  line: Line;
  rev: Line;
  lantern: [number, number];
}

export interface MotionState {
  mood: CitizenMood;
  sinceMs: number;
  /** Way back to the door from where the citizen stood at sinceMs (null: already at the door). */
  home: Line | null;
  /** Inside the house at sinceMs. */
  inside: boolean;
  gather: GatherPlan | null;
}

export const INITIAL_MOTION: MotionState = { mood: "stroll", sinceMs: -Infinity, home: null, inside: false, gather: null };

export interface CitizenPose {
  x: number;
  y: number;
  z: number;
  /** Rotation about y; 0 faces +z (toward the default camera). */
  heading: number;
  /** Total lift: the step bounce plus any hop (gathering by the lantern). */
  bob: number;
  /** Lift from hops only (not from walking steps). */
  hop: number;
  /** Walking speed as a share of full speed, 0 standing to 1; eases in and out of starts and stops. */
  gait: number;
  /** Step phase in radians (pi per step), from the distance walked and the seed. */
  stride: number;
  /** Uneven steps (Sick citizens limping home). */
  limp: boolean;
  scale: number;
  visible: boolean;
  /** Head turn for glancing around, -1 to 1 (shifts the face sideways). */
  look: number;
}

export const newPose = (): CitizenPose => ({ x: 0, y: PATH_Y, z: 0, heading: 0, bob: 0, hop: 0, gait: 0, stride: 0, limp: false, scale: 1, visible: true, look: 0 });

interface Home {
  line: Line | null;
  inside: boolean;
}

const scratchTimeline: TimelinePoint = { k: 0, seg: "door", local: 0, left: 0 };
const scratchNextDoor: TimelinePoint = { k: 0, seg: "door", local: 0, left: 0 };
const scratchShape: GaitShape = newGaitShape();

const lerpAngle = (a: number, b: number, t: number): number => a + angleDelta(a, b) * Math.min(Math.max(t, 0), 1);
const headingOf = (dx: number, dz: number, fallback: number): number => (Math.abs(dx) + Math.abs(dz) < 1e-9 ? fallback : Math.atan2(dx, dz));
/** Uneven limp: distance after `tau` seconds at average speed v; its speed swings but never stops. */
const limpDistance = (v: number, tau: number): number => v * tau + ((0.3 * v) / (Math.PI * 2.8)) * Math.sin(Math.PI * 2.8 * tau);

function atDoor(route: CitizenRoute, out: CitizenPose): void {
  out.x = route.door[0];
  out.z = route.door[1];
  out.heading = 0;
}

/** Result of `lineFrame`: the point at the distance asked and the heading there. */
const frameAt = { x: 0, z: 0, heading: 0 };
/**
 * Point and heading at distance s along a line, looking a little ahead so corners are anticipated. The result
 * is left in `frameAt`. Both samples are done inline (same arithmetic as sampleLine): this runs several times per
 * citizen per frame, and every call with number arguments or a number result would box them on the heap.
 */
function lineFrame(line: Line, s: number, fallback: number): void {
  const n = line.x.length;
  if (n === 1 || line.length <= 0) {
    // sampleLine's degenerate case: one point, direction (0, 1), and the ahead point is the same point.
    frameAt.x = line.x[0] ?? 0;
    frameAt.z = line.z[0] ?? 0;
    frameAt.heading = headingOf(0, 1, fallback);
    return;
  }
  const d = Math.min(Math.max(s, 0), line.length);
  let i = 1;
  while (i < n - 1 && line.cum[i]! < d) i++;
  let seg = line.cum[i]! - line.cum[i - 1]!;
  let t = seg > 0 ? (d - line.cum[i - 1]!) / seg : 0;
  let ax = line.x[i - 1]!;
  let az = line.z[i - 1]!;
  const dx0 = line.x[i]! - ax;
  const dz0 = line.z[i]! - az;
  const px = ax + dx0 * t;
  const pz = az + dz0 * t;
  const d2 = Math.min(Math.max(Math.min(s + LOOK_AHEAD, line.length), 0), line.length);
  let j = 1;
  while (j < n - 1 && line.cum[j]! < d2) j++;
  seg = line.cum[j]! - line.cum[j - 1]!;
  t = seg > 0 ? (d2 - line.cum[j - 1]!) / seg : 0;
  ax = line.x[j - 1]!;
  az = line.z[j - 1]!;
  const qx = ax + (line.x[j]! - ax) * t;
  const qz = az + (line.z[j]! - az) * t;
  frameAt.x = px;
  frameAt.z = pz;
  const dx = qx - px;
  const dz = qz - pz;
  frameAt.heading = dx * dx + dz * dz > 1e-8 ? Math.atan2(dx, dz) : headingOf(dx0, dz0, fallback);
}
/** Heading at distance s along a line (see lineFrame). */
function lineHeading(line: Line, s: number, fallback: number): number {
  lineFrame(line, s, fallback);
  return frameAt.heading;
}
function onLine(line: Line, s: number, out: CitizenPose): void {
  lineFrame(line, s, out.heading);
  out.heading = frameAt.heading;
  out.x = frameAt.x;
  out.z = frameAt.z;
}
/** Walking at distance s with gait g: the step phase and the bounce that goes with it. */
function stepping(route: CitizenRoute, s: number, g: number, limp: boolean, out: CitizenPose): void {
  out.gait = g;
  out.limp = limp;
  out.stride = (Math.PI * s) / STRIDE + route.stepPhase;
  out.bob = out.hop + gaitShape(out.stride, g, limp, false, scratchShape).bob;
}

function strollPose(route: CitizenRoute, tMs: number, out: CitizenPose, home?: Home): void {
  const p = timelineAt(route, tMs, scratchTimeline);
  const line = route.out[p.k]!;
  const back = route.back[p.k]!;
  const T = line.length / route.speed;
  if (p.seg === "out" || p.seg === "back") {
    const walking = p.seg === "out" ? line : back;
    const s = route.speed * easedTime(T, p.local);
    onLine(walking, s, out);
    stepping(route, s, easedRate(T, p.local), false, out);
    if (p.left < PRE_TURN) {
      // Start turning just before stopping: round at the spot, toward the camera at the door.
      const u = (PRE_TURN - p.left) / TURN_SECONDS;
      out.heading = p.seg === "out" ? lerpAngle(out.heading, out.heading + Math.PI, u) : lerpAngle(out.heading, 0, u);
    }
    if (home) home.line = p.seg === "out" ? subLine(back, line.length - s, back.length) : subLine(back, s, back.length);
  } else if (p.seg === "spot") {
    onLine(line, line.length, out);
    const outHeading = out.heading;
    // Turn around, then glance about before walking back.
    out.heading = lerpAngle(outHeading, outHeading + Math.PI, (p.local + PRE_TURN) / TURN_SECONDS);
    out.look = Math.sin(p.local * 2.3 + route.seed) * Math.min(1, p.local / TURN_SECONDS) * 0.6;
    if (home) home.line = back;
  } else {
    const arrive = lineHeading(back, back.length, 0);
    atDoor(route, out);
    const next = route.out[(p.k + 1) % route.out.length]!;
    const leave = lineHeading(next, 0, 0);
    const faced = lerpAngle(arrive, 0, (p.local + PRE_TURN) / TURN_SECONDS);
    out.heading = p.left < TURN_SECONDS ? lerpAngle(faced, leave, 1 - p.left / TURN_SECONDS) : faced;
    if (home) home.line = null;
  }
}

function evaluate(route: CitizenRoute, st: MotionState, tMs: number, out: CitizenPose, home?: Home): void {
  out.y = PATH_Y;
  out.bob = 0;
  out.hop = 0;
  out.gait = 0;
  out.stride = route.stepPhase;
  out.limp = false;
  out.scale = 1;
  out.visible = true;
  out.look = 0;
  if (home) {
    home.line = null;
    home.inside = false;
  }
  let e = (tMs - st.sinceMs) / 1000;
  const fade = DOOR_FADE_MS / 1000;
  if (st.inside) {
    atDoor(route, out);
    if (st.mood === "sick") {
      out.visible = false;
      out.scale = 0;
      if (home) home.inside = true;
      return;
    }
    if (e < fade) {
      out.scale = Math.max(0, e / fade);
      if (home) home.inside = e < fade / 2;
      return;
    }
    e -= fade;
  }
  if (st.home && st.home.length > 0) {
    const sick = st.mood === "sick";
    const v = sick ? route.speed * SICK_SPEED_FACTOR : st.mood === "huddle" ? SCURRY_SPEED : route.speed;
    const T = st.home.length / v;
    const dur = easedDuration(T);
    if (e < dur) {
      const tau = easedTime(T, e);
      const s = sick ? (limpDistance(v, tau) * st.home.length) / limpDistance(v, T) : v * tau;
      onLine(st.home, s, out);
      stepping(route, s, easedRate(T, e), sick, out);
      if (home) home.line = subLine(st.home, s, st.home.length);
      return;
    }
    e -= dur;
  }
  const tSec = tMs / 1000;
  if (st.mood === "sick") {
    atDoor(route, out);
    out.heading = Math.PI; // facing the door
    if (e < fade) {
      out.scale = 1 - e / fade;
      if (home) home.inside = false;
    } else {
      out.scale = 0;
      out.visible = false;
      if (home) home.inside = true;
    }
    return;
  }
  if (st.mood === "huddle") {
    atDoor(route, out);
    const ph = route.seed % 97;
    out.x += SHIVER_AMPLITUDE * (0.6 * Math.sin(tSec * 53 + ph) + 0.4 * Math.sin(tSec * 71 + 2 * ph));
    out.z += SHIVER_AMPLITUDE * (0.6 * Math.sin(tSec * 47 + 3 * ph) + 0.4 * Math.sin(tSec * 67 + ph));
    out.look = Math.sin(tSec * 0.9 + ph) * Math.sin(tSec * 0.37 + ph * 0.5);
    out.heading = out.look * 0.9;
    return;
  }
  if (st.gather) {
    const g = st.gather;
    const T = g.line.length / TROT_SPEED;
    const travel = easedDuration(T);
    if (e < travel) {
      const s = TROT_SPEED * easedTime(T, e);
      onLine(g.line, s, out);
      stepping(route, s, easedRate(T, e), false, out);
      if (home) home.line = subLine(g.rev, g.line.length - s, g.rev.length);
      return;
    }
    e -= travel;
    if (e < GATHER_MS / 1000) {
      onLine(g.line, g.line.length, out);
      out.heading = headingOf(g.lantern[0] - out.x, g.lantern[1] - out.z, 0);
      out.hop = Math.abs(Math.sin(tSec * 6.5 + (route.seed % 13))) * GATHER_HOP;
      out.bob = out.hop;
      if (home) home.line = g.rev;
      return;
    }
    e -= GATHER_MS / 1000;
    if (e < travel) {
      const s = TROT_SPEED * easedTime(T, e);
      onLine(g.rev, s, out);
      stepping(route, s, easedRate(T, e), false, out);
      if (home) home.line = subLine(g.rev, s, g.rev.length);
      return;
    }
    e -= travel;
  }
  if (Number.isFinite(st.sinceMs)) {
    // Free at the door from this moment; wait there until the stroll timeline comes past the door.
    const freeMs = tMs - e * 1000;
    if (tMs < nextDoorMs(route, freeMs)) {
      atDoor(route, out);
      return;
    }
  }
  strollPose(route, tMs, out, home);
}

/**
 * Pose of a citizen at `tMs`: world x/y/z, heading, bob, gait, scale and visibility. Pure. With reduced
 * motion the citizen stands still at its door, and a Sick citizen is simply inside (an instant cut).
 */
export function citizenPose(route: CitizenRoute, state: MotionState, tMs: number, reducedMotion: boolean, out: CitizenPose = newPose()): CitizenPose {
  if (reducedMotion) {
    atDoor(route, out);
    out.y = PATH_Y;
    out.bob = 0;
    out.hop = 0;
    out.gait = 0;
    out.stride = 0;
    out.limp = false;
    out.look = 0;
    out.visible = state.mood !== "sick";
    out.scale = out.visible ? 1 : 0;
    return out;
  }
  evaluate(route, state, tMs, out);
  return out;
}

export function copyPose(from: CitizenPose, to: CitizenPose): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.heading = from.heading;
  to.bob = from.bob;
  to.hop = from.hop;
  to.gait = from.gait;
  to.stride = from.stride;
  to.limp = from.limp;
  to.scale = from.scale;
  to.visible = from.visible;
  to.look = from.look;
}
/**
 * Two remembered poses per citizen. One crowding frame asks for the pose at the same time up to three
 * times (the step, the move, the face), so the answer is kept and copied instead of evaluated again.
 * An entry is only used for the same route and motion state, so a new mood or route starts clean.
 */
export interface PoseCache {
  route: (CitizenRoute | null)[];
  state: (MotionState | null)[];
  /** Times of the two slots per citizen (NaN: empty). */
  t: Float64Array;
  next: Uint8Array;
  pose: CitizenPose[];
}
export function createPoseCache(n: number): PoseCache {
  return { route: new Array<CitizenRoute | null>(n).fill(null), state: new Array<MotionState | null>(n).fill(null), t: new Float64Array(n * 2).fill(NaN), next: new Uint8Array(n), pose: Array.from({ length: n * 2 }, newPose) };
}
/** `citizenPose(route, state, tMs, false, out)` for citizen `i`, from the cache when this time was just evaluated. */
export function cachedCitizenPose(cache: PoseCache, i: number, route: CitizenRoute, state: MotionState, tMs: number, out: CitizenPose): void {
  if (i >= cache.route.length) return evaluate(route, state, tMs, out);
  if (cache.route[i] !== route || cache.state[i] !== state) {
    cache.route[i] = route;
    cache.state[i] = state;
    cache.t[2 * i] = NaN;
    cache.t[2 * i + 1] = NaN;
  }
  if (cache.t[2 * i] === tMs) return copyPose(cache.pose[2 * i]!, out);
  if (cache.t[2 * i + 1] === tMs) return copyPose(cache.pose[2 * i + 1]!, out);
  const slot = 2 * i + cache.next[i]!;
  cache.next[i] = cache.next[i]! ^ 1;
  evaluate(route, state, tMs, cache.pose[slot]!);
  cache.t[slot] = tMs;
  copyPose(cache.pose[slot]!, out);
}
/** State after switching to `mood` (or starting a lantern gathering) at `tMs`, starting from wherever `prev` had the citizen. */
export function nextMotionState(route: CitizenRoute, prev: MotionState, mood: CitizenMood, tMs: number, gather: GatherPlan | null = null): MotionState {
  const home: Home = { line: null, inside: false };
  evaluate(route, prev, tMs, newPose(), home);
  const line = home.line && home.line.length > 1e-6 ? home.line : null;
  return { mood, sinceMs: tMs, home: line, inside: home.inside, gather: mood === "stroll" ? gather : null };
}

// ---- Freed gathering ----------------------------------------------------------------------

/** Pure: ids of Districts that became Freed (lanterns lit) between two Cursed views. */
export function detectFreed(prev: VillageViewModel | null, curr: VillageViewModel | null): string[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed") return [];
  const before = new Map(prev.districts.map((d) => [d.id, d.lanterns]));
  return curr.districts.filter((d) => d.lanterns && before.get(d.id) === false).map((d) => d.id);
}

/** Where the district's lantern stands: the first decor spot, as FreedDecor places it. */
export function lanternPosition(houseTiles: readonly Tile[]): [number, number] | null {
  const spot = decorSpots(houseTiles)[0];
  if (!spot) return null;
  const [x, z] = tileWorld(spot.tile);
  return [x + spot.dx, z + spot.dz];
}

/** The `index`th of `count` places in a half circle in front of the lantern, pushed clear of houses. */
export function gatherSpot(lantern: P2, index: number, count: number, obstacles: readonly Obstacle[]): [number, number] {
  const a = Math.PI * (0.15 + (0.7 * (index + 0.5)) / Math.max(count, 1));
  const r = GATHER_RADIUS + (index % 2) * 0.12;
  let p: [number, number] = [lantern[0] + Math.cos(a) * r, lantern[1] + Math.sin(a) * r];
  for (const o of obstacles) {
    const d = hyp(p[0] - o.x, p[1] - o.z);
    const min = o.keep + 0.03;
    if (d < min && d > 1e-6) p = [o.x + ((p[0] - o.x) / d) * min, o.z + ((p[1] - o.z) / d) * min];
  }
  return p;
}

/** Walk from the door to `spot` near the lantern house: around house rings and along clear lanes. */
export function gatherPlan(route: CitizenRoute, citizenTile: Tile, graph: DistrictGraph, lanternTile: Tile, lantern: P2, spot: P2): GatherPlan {
  const from = tileKey(citizenTile);
  const goal = tileKey(lanternTile);
  const prev = new Map<string, { node: string; exit: Exit } | null>([[from, null]]);
  const queue = [from];
  while (queue.length > 0 && !prev.has(goal)) {
    const k = queue.shift()!;
    for (const exit of graph.houses.get(k)?.exits ?? []) {
      if (exit.to === null || prev.has(exit.to)) continue;
      prev.set(exit.to, { node: k, exit });
      queue.push(exit.to);
    }
  }
  // No clear way there: celebrate right at the own door.
  let pts: [number, number][] = [route.door];
  if (prev.has(goal)) {
    const hops: Exit[] = [];
    for (let k = goal; prev.get(k); k = prev.get(k)!.node) hops.unshift(prev.get(k)!.exit);
    const way: [number, number][] = [route.door];
    let angle = route.doorAngle;
    let node = graph.houses.get(from);
    // A door stepped off the ring (hemmed in by neighbours) has no clear way round: stay there.
    let ok = node !== undefined && hyp(route.door[0] - node.centre[0], route.door[1] - node.centre[1]) <= node.ring + 1e-6;
    for (const hop of hops) {
      const around = node && clearArc(node.centre, node.ring, angle, hop.angle, graph.obstacles);
      if (!around) {
        ok = false;
        break;
      }
      way.push(...around, ...hop.points);
      node = graph.houses.get(hop.to!);
      angle = hop.toAngle;
    }
    if (ok && node) {
      const around = clearArc(node.centre, node.ring, angle, angleOf(spot, node.centre), graph.obstacles);
      const last = around?.[around.length - 1] ?? way[way.length - 1]!;
      const final = densify([last, spot]);
      if (around && clearOf(spot, graph.obstacles) && final.every((p) => clearOf(p, graph.obstacles))) pts = [...way, ...around, [spot[0], spot[1]]];
    }
  }
  const line = makeLine(pts);
  return { line, rev: reverseLine(line), lantern: [lantern[0], lantern[1]] };
}

// ---- Whole village ------------------------------------------------------------------------

export interface WalkNetwork {
  routes: Map<string, CitizenRoute>;
  graphs: Map<string, DistrictGraph>;
  /** House tiles of each district in its citizen order (FreedDecor's order). */
  districtTiles: Map<string, Tile[]>;
  /** Every house and the castle, with their keep-out radii. */
  obstacles: Obstacle[];
}

/** Paths, walk graphs and a route for every citizen of the view. */
export function walkNetwork(view: Pick<VillageViewModel, "citizens" | "districts">): WalkNetwork {
  const byPath = new Map(view.citizens.map((c) => [c.path, c]));
  const districtTiles = new Map(view.districts.map((d) => [d.id, d.citizenPaths.flatMap((p) => (byPath.has(p) ? [byPath.get(p)!.tile] : []))]));
  const paths = deriveVillagePaths(view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: districtTiles.get(d.id) ?? [] })));
  const obstacles = houseObstacles(view.citizens);
  const graphs = new Map<string, DistrictGraph>();
  for (const [id, tiles] of districtTiles) graphs.set(id, districtGraph(id, tiles, paths, obstacles));
  const routes = new Map<string, CitizenRoute>();
  for (const c of view.citizens) {
    const graph = graphs.get(c.districtId) ?? districtGraph(c.districtId, [c.tile], [], obstacles);
    routes.set(c.path, citizenRoute(c, graph));
  }
  return { routes, graphs, districtTiles, obstacles };
}

/**
 * Everything `walkNetwork` reads from a view, as one string: each citizen's path, seed, house model and state,
 * district and tile, and each district's id, anchor and members. Faces, tints, dark and lantern flags are not in it,
 * so a test result that only changes expressions does not rebuild the routes.
 */
export function walkNetworkKey(view: Pick<VillageViewModel, "citizens" | "districts">): string {
  let key = "";
  for (const c of view.citizens) key += `${c.path}|${c.seed}|${c.houseModel}|${c.houseState}|${c.districtId}|${c.tile.q},${c.tile.r};`;
  key += "#";
  for (const d of view.districts) key += `${d.id}|${d.seedAnchor.q},${d.seedAnchor.r}|${d.citizenPaths.join(",")};`;
  return key;
}
const NETWORK_CACHE_SIZE = 4;
const networkCache = new Map<string, WalkNetwork>();
/**
 * `walkNetwork` remembered by `walkNetworkKey` (the last few, so the Cozy and Cursed projections of one world and
 * the warm-up's second pass share one result). The routes of 250 citizens take tens of milliseconds to build, and
 * the same view arrives again with every message that changes only faces or tints.
 */
export function walkNetworkCached(view: Pick<VillageViewModel, "citizens" | "districts">): WalkNetwork {
  const key = walkNetworkKey(view);
  const hit = networkCache.get(key);
  if (hit) {
    networkCache.delete(key);
    networkCache.set(key, hit);
    return hit;
  }
  const built = walkNetwork(view);
  networkCache.set(key, built);
  if (networkCache.size > NETWORK_CACHE_SIZE) networkCache.delete(networkCache.keys().next().value as string);
  return built;
}
/** Gathering plans for every citizen of a newly Freed district. */
export function districtGathering(network: WalkNetwork, view: Pick<VillageViewModel, "citizens" | "districts">, districtId: string): Map<string, GatherPlan> {
  const out = new Map<string, GatherPlan>();
  const tiles = network.districtTiles.get(districtId) ?? [];
  const graph = network.graphs.get(districtId);
  const district = view.districts.find((d) => d.id === districtId);
  const lantern = lanternPosition(tiles);
  const lanternTile = decorSpots(tiles)[0]?.tile;
  if (!graph || !district || !lantern || !lanternTile) return out;
  const byPath = new Map(view.citizens.map((c) => [c.path, c]));
  const members = district.citizenPaths.filter((p) => byPath.has(p) && network.routes.has(p));
  members.forEach((path, i) => {
    const spot = gatherSpot(lantern, i, members.length, network.obstacles);
    out.set(path, gatherPlan(network.routes.get(path)!, byPath.get(path)!.tile, graph, lanternTile, lantern, spot));
  });
  return out;
}

// ---- Crowding: citizens never pass through each other ---------------------------------------

/** Gap kept between two bodies on top of their widest (squashed) radii. */
export const CROWD_MARGIN = 0.02;
/** Closest two visible citizens' centres ever come: two squashed bodies plus the margin. */
export const crowdDistance = (bodyRadius: number): number => 2 * bodyRadius * SQUASH_WIDEST + CROWD_MARGIN;
/** Farthest a citizen steps aside off its lane, and how fast it steps aside (world units per second). */
export const MAX_OFFSET = 0.2;
export const OFFSET_SPEED = 0.45;
/** No citizen ever moves faster than this (world units per second): no teleports. */
export const MAX_CROWD_SPEED = 1.6;
/** Frames longer than this count as this long, so a stalled tab does not fling citizens. */
export const CROWD_MAX_DT_MS = 100;
/** Crowding may use this much of the walk margin: still clear of every measured footprint plus a body. */
export const CROWD_WALL_SLACK = 0.03;
/** How far ahead (ms of the citizen's own clock) it looks for someone in the way. */
const CROWD_LOOK_MS = 400;
const COMFORT = 0.1;
const SLOW_RATE = 0.25;
/** After waiting this long the own clock runs on, so a jam can never last. */
const HOLD_ESCAPE_S = 2;
const BUCKETS = 1024;

/** Per-citizen crowding state, index-aligned with the citizen list. Reused every frame (no allocation). */
export interface Crowd {
  n: number;
  /** Indices in right-of-way order: lower seed first. */
  order: Int32Array;
  /** Each citizen's own clock (ms); it stops while the citizen waits. */
  clock: Float64Array;
  /** Own clock rate 0..1: eases down when someone is in the way ahead, and back up when clear. */
  rate: Float64Array;
  /** Sideways offset off the lane (positive: right of the heading) and the side it steps to (-1, 0, 1). */
  offset: Float64Array;
  side: Int8Array;
  /** Shown heading: turns toward the pose heading at most MAX_TURN_RATE. */
  heading: Float64Array;
  x: Float64Array;
  z: Float64Array;
  visible: Uint8Array;
  /** Seconds spent waiting in a row. */
  held: Float64Array;
  head: Int32Array;
  next: Int32Array;
  cell: number;
}

export function createCrowd(seeds: readonly number[], clockMs: number): Crowd {
  const n = seeds.length;
  const order = Int32Array.from(seeds.map((_, i) => i).sort((a, b) => seeds[a]! - seeds[b]! || a - b));
  return {
    n,
    order,
    clock: new Float64Array(n).fill(clockMs),
    rate: new Float64Array(n).fill(1),
    offset: new Float64Array(n),
    side: new Int8Array(n),
    heading: new Float64Array(n),
    x: new Float64Array(n),
    z: new Float64Array(n),
    visible: new Uint8Array(n),
    held: new Float64Array(n),
    head: new Int32Array(BUCKETS).fill(-1),
    next: new Int32Array(n).fill(-1),
    cell: 1,
  };
}

/** Copy citizen `i` of one crowd to slot `j` of another (when the citizen list changes). */
export function copyCrowdEntry(from: Crowd, i: number, to: Crowd, j: number): void {
  to.clock[j] = from.clock[i]!;
  to.rate[j] = from.rate[i]!;
  to.offset[j] = from.offset[i]!;
  to.side[j] = from.side[i]!;
  to.heading[j] = from.heading[i]!;
  to.x[j] = from.x[i]!;
  to.z[j] = from.z[i]!;
  to.visible[j] = from.visible[i]!;
  to.held[j] = from.held[i]!;
}

/** Houses and the castle on a coarse grid, for fast "is this spot clear of every wall" checks. */
export interface WallGrid {
  cell: number;
  cells: Map<number, number[]>;
  x: Float64Array;
  z: Float64Array;
  r2: Float64Array;
}

const wallKey = (cx: number, cz: number): number => cx * 65536 + cz;

export function wallGrid(obstacles: readonly Obstacle[], slack = CROWD_WALL_SLACK): WallGrid {
  const cell = 1.5;
  const g: WallGrid = { cell, cells: new Map(), x: new Float64Array(obstacles.length), z: new Float64Array(obstacles.length), r2: new Float64Array(obstacles.length) };
  obstacles.forEach((o, k) => {
    const r = Math.max(0, o.keep - slack);
    g.x[k] = o.x;
    g.z[k] = o.z;
    g.r2[k] = r * r;
    for (let cx = Math.floor((o.x - r) / cell); cx <= Math.floor((o.x + r) / cell); cx++)
      for (let cz = Math.floor((o.z - r) / cell); cz <= Math.floor((o.z + r) / cell); cz++) {
        const key = wallKey(cx, cz);
        const list = g.cells.get(key);
        if (list) list.push(k);
        else g.cells.set(key, [k]);
      }
  });
  return g;
}

/** True when (x, z) is clear of every wall in the grid. No allocation. */
export function wallClear(g: WallGrid, x: number, z: number): boolean {
  const list = g.cells.get(wallKey(Math.floor(x / g.cell), Math.floor(z / g.cell)));
  if (!list) return true;
  for (let k = 0; k < list.length; k++) {
    const o = list[k]!;
    const dx = x - g.x[o]!;
    const dz = z - g.z[o]!;
    if (dx * dx + dz * dz < g.r2[o]!) return false;
  }
  return true;
}

const bucketOf = (cx: number, cz: number): number => (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & (BUCKETS - 1);

function hashInsert(c: Crowd, i: number): void {
  const b = bucketOf(Math.floor(c.x[i]! / c.cell), Math.floor(c.z[i]! / c.cell));
  c.next[i] = c.head[b]!;
  c.head[b] = i;
}

/** True when another visible citizen stands closer than d to (x, z). Positions move less than a cell per frame, so the 3x3 cells around suffice. */
function crowdedAt(c: Crowd, self: number, x: number, z: number, d: number): boolean {
  const cx = Math.floor(x / c.cell);
  const cz = Math.floor(z / c.cell);
  const d2 = d * d;
  for (let ox = -1; ox <= 1; ox++)
    for (let oz = -1; oz <= 1; oz++)
      for (let j = c.head[bucketOf(cx + ox, cz + oz)]!; j >= 0; j = c.next[j]!) {
        if (j === self || !c.visible[j]) continue;
        const dx = x - c.x[j]!;
        const dz = z - c.z[j]!;
        if (dx * dx + dz * dz < d2) return true;
      }
  return false;
}

const moveToward = (v: number, target: number, step: number): number => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));

/** Move citizen i toward (tx, tz) by at most maxStep, if that spot is clear of walls and of everyone else. */
function tryMove(c: Crowd, i: number, tx: number, tz: number, maxStep: number, d: number, walls: WallGrid): boolean {
  let dx = tx - c.x[i]!;
  let dz = tz - c.z[i]!;
  const len = hyp(dx, dz);
  if (len > maxStep) {
    dx *= maxStep / len;
    dz *= maxStep / len;
  }
  const nx = c.x[i]! + dx;
  const nz = c.z[i]! + dz;
  if (!wallClear(walls, nx, nz) || crowdedAt(c, i, nx, nz, d)) return false;
  c.x[i] = nx;
  c.z[i] = nz;
  return true;
}

/** A clear spot for an appearing citizen: its own spot, else the nearest free one around it. */
function placeNear(c: Crowd, i: number, px: number, pz: number, d: number, walls: WallGrid): boolean {
  for (let r = 0; r <= 1.2 + 1e-9; r += 0.06) {
    const n = r === 0 ? 1 : 12;
    for (let k = 0; k < n; k++) {
      const a = (k * Math.PI * 2) / n;
      const x = px + Math.cos(a) * r;
      const z = pz + Math.sin(a) * r;
      if (wallClear(walls, x, z) && !crowdedAt(c, i, x, z, d)) {
        c.x[i] = x;
        c.z[i] = z;
        return true;
      }
    }
  }
  return false;
}

/** Pose of citizen i at its own time tMs (the caller's citizenPose, without allocation). */
export type PoseAt = (i: number, tMs: number, out: CitizenPose) => void;

const crowdPose = newPose();
const aheadPose = newPose();

/**
 * One frame of crowding. In right-of-way order (lower seed first), each citizen advances its own
 * clock and takes its pose plus a sideways offset, if that spot keeps clear of every wall and of every
 * other citizen (citizens already moved this frame where they are now, the rest where they stood).
 * Seeing someone in its way ahead, it slows (eased) and steps aside to its right (left if the right
 * is blocked). With no room, it waits where it stands, which is always clear, so no two visible
 * centres ever come closer than crowdDistance and nobody enters a wall. Moves are capped at
 * MAX_CROWD_SPEED. Deterministic and allocation-free; O(n) with the spatial hash.
 */
export function stepCrowd(c: Crowd, dtMs: number, bodyRadius: number, walls: WallGrid, poseAt: PoseAt): void {
  const ms = Math.min(Math.max(dtMs, 0), CROWD_MAX_DT_MS);
  const dt = ms / 1000;
  const d = crowdDistance(bodyRadius);
  const maxStep = MAX_CROWD_SPEED * dt;
  const dOff = OFFSET_SPEED * dt;
  c.cell = d + COMFORT + (MAX_CROWD_SPEED * CROWD_MAX_DT_MS) / 1000;
  c.head.fill(-1);
  for (let i = 0; i < c.n; i++) if (c.visible[i]) hashInsert(c, i);
  const p = crowdPose;
  for (let k = 0; k < c.n; k++) {
    const i = c.order[k]!;
    const t0 = c.clock[i]!;
    poseAt(i, t0 + ms, p);
    if (!p.visible) {
      c.visible[i] = 0;
      c.clock[i] = t0 + ms;
      c.rate[i] = 1;
      c.offset[i] = 0;
      c.side[i] = 0;
      c.held[i] = 0;
      c.heading[i] = p.heading;
      continue;
    }
    if (!c.visible[i]) {
      // Appearing (first frame, or out of the door): on its spot or the nearest free one; else it waits inside.
      if (placeNear(c, i, p.x, p.z, d, walls)) {
        c.visible[i] = 1;
        c.clock[i] = t0 + ms;
        c.rate[i] = 1;
        c.offset[i] = 0;
        c.side[i] = 0;
        c.held[i] = 0;
        c.heading[i] = p.heading;
        hashInsert(c, i);
      }
      continue;
    }
    const h = turnToward(c.heading[i]!, p.heading, dt);
    c.heading[i] = h;
    const rx = Math.cos(h);
    const rz = -Math.sin(h);
    const o = c.offset[i]!;
    poseAt(i, t0 + CROWD_LOOK_MS, aheadPose);
    const blocked = aheadPose.visible && crowdedAt(c, i, aheadPose.x + o * rx, aheadPose.z + o * rz, d + COMFORT);
    if (blocked && c.side[i] === 0) c.side[i] = 1;
    const want = blocked ? c.side[i]! * MAX_OFFSET : 0;
    const oA = moveToward(o, want, dOff);
    const oB = moveToward(o, -want, dOff);
    const rate = moveToward(c.rate[i]!, blocked ? SLOW_RATE : 1, dt / EASE_SECONDS);
    const t1 = t0 + ms * rate;
    poseAt(i, t1, p);
    if (!p.visible) {
      c.visible[i] = 0;
      c.clock[i] = t1;
      continue;
    }
    let moved = tryMove(c, i, p.x + oA * rx, p.z + oA * rz, maxStep, d, walls);
    let o1 = oA;
    if (!moved && blocked) {
      moved = tryMove(c, i, p.x + oB * rx, p.z + oB * rz, maxStep, d, walls);
      o1 = oB;
    }
    if (moved) {
      c.clock[i] = t1;
      c.rate[i] = rate;
      c.held[i] = 0;
    } else {
      // In the way: step aside on the spot (own clock stopped), else wait where it stands.
      poseAt(i, t0, p);
      moved = tryMove(c, i, p.x + oA * rx, p.z + oA * rz, maxStep, d, walls);
      o1 = oA;
      if (!moved) {
        moved = tryMove(c, i, p.x + oB * rx, p.z + oB * rz, maxStep, d, walls);
        o1 = oB;
      }
      c.rate[i] = 0;
      c.held[i] = c.held[i]! + dt;
      c.clock[i] = c.held[i]! > HOLD_ESCAPE_S ? t1 : t0;
      if (!moved) o1 = o;
    }
    if (blocked && o1 !== 0 && Math.sign(o1) === -c.side[i]!) c.side[i] = -c.side[i]!;
    c.offset[i] = o1;
    if (!blocked && Math.abs(o1) < 1e-9) c.side[i] = 0;
  }
}
