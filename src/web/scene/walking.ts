// Pure movement for walking Citizens. No three or React imports, so it runs in node tests.
// Time is always passed in (ms); equal inputs give equal outputs.
import type { Tile } from "@core/types";
import type { CitizenView, DistrictView, VillageViewModel } from "@core/view";
import { deriveVillagePaths, pathPolyline, tileWorld, type VillagePath } from "@core/scenery";
import type { QualityTier } from "../state/quality";
import { MIN_HOUSE_HEIGHT, PATH_Y, decorSpots, faceOffsetFor } from "./sceneMath";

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
  /** Horizontal radius of the squashed-sphere body. */
  bodyRadius: number;
  /** Vertical half height of the body; it sits on the ground, centred at bodyY. */
  bodyHalfHeight: number;
  bodyY: number;
  faceSize: number;
  /** Face sprite centre above the ground; the face overlaps the body top a little. */
  faceY: number;
}

export function villagerLayout(height: number): VillagerLayout {
  return {
    height,
    bodyRadius: 0.27 * height,
    bodyHalfHeight: 0.22 * height,
    bodyY: 0.22 * height,
    faceSize: 0.6 * height,
    faceY: 0.7 * height,
  };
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
    if (n > 0 && Math.hypot(x - line.x[n - 1]!, z - line.z[n - 1]!) < 1e-6) continue;
    line.length += n > 0 ? Math.hypot(x - line.x[n - 1]!, z - line.z[n - 1]!) : 0;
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
      const n = Math.max(1, Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / step));
      for (let k = 1; k < n; k++) out.push([a[0] + ((p[0] - a[0]) * k) / n, a[1] + ((p[1] - a[1]) * k) / n]);
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

// ---- Walk network -------------------------------------------------------------------------

/** No walked point comes closer than this to any house centre (houses reach about 0.73 out). */
export const HOUSE_FOOTPRINT = 0.75;
/** Citizens circle their house on this ring: clear of the house, inside its tile (inradius 1). */
export const RING_RADIUS = 0.95;
/** Longest stretch of a lane walked on one stroll. */
export const MAX_LANE_STROLL = 1.8;
const ARC_STEP = Math.PI / 10;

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
  exits: Exit[];
}

export interface DistrictGraph {
  districtId: string;
  houses: Map<string, HouseNode>;
  tiles: Set<string>;
}

const angleOf = (p: P2, c: P2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);

function clearOf(p: P2, houses: readonly P2[], min = HOUSE_FOOTPRINT): boolean {
  for (const h of houses) if (Math.hypot(p[0] - h[0], p[1] - h[1]) < min) return false;
  return true;
}

/** Walkable lanes of one district: each lane's points between the two house rings, if all clear and inside the district. */
export function districtGraph(districtId: string, tiles: readonly Tile[], paths: readonly VillagePath[], allHouses: readonly P2[]): DistrictGraph {
  const tileSet = new Set(tiles.map(tileKey));
  const houses = new Map<string, HouseNode>();
  for (const t of tiles) houses.set(tileKey(t), { centre: tileWorld(t), exits: [] });
  const inside = (p: P2): boolean => tileSet.has(tileKey(worldToTile(p[0], p[1])));
  for (const path of paths) {
    if (path.districtId !== districtId) continue;
    const a = houses.get(tileKey(path.from));
    if (!a) continue;
    const pts = densify(pathPolyline(path));
    const i = pts.findIndex((p) => Math.hypot(p[0] - a.centre[0], p[1] - a.centre[1]) >= RING_RADIUS);
    if (i < 0) continue;
    if (path.kind === "lane") {
      const b = houses.get(tileKey(path.to));
      if (!b) continue;
      let j = pts.length - 1;
      while (j >= 0 && Math.hypot(pts[j]![0] - b.centre[0], pts[j]![1] - b.centre[1]) < RING_RADIUS) j--;
      if (j < i) continue;
      const seg = pts.slice(i, j + 1);
      if (!seg.every((p) => clearOf(p, allHouses) && inside(p))) continue;
      const end = seg[seg.length - 1]!;
      a.exits.push({ to: tileKey(path.to), angle: angleOf(seg[0]!, a.centre), toAngle: angleOf(end, b.centre), points: seg });
      b.exits.push({ to: tileKey(path.from), angle: angleOf(end, b.centre), toAngle: angleOf(seg[0]!, a.centre), points: [...seg].reverse() });
    } else {
      const seg: [number, number][] = [];
      let walked = 0;
      for (let k = i; k < pts.length; k++) {
        const p = pts[k]!;
        if (!clearOf(p, allHouses) || !inside(p)) break;
        if (seg.length > 0) walked += Math.hypot(p[0] - seg[seg.length - 1]![0], p[1] - seg[seg.length - 1]![1]);
        if (walked > MAX_LANE_STROLL) break;
        seg.push(p);
      }
      if (walked >= 0.3) a.exits.push({ to: null, angle: angleOf(seg[0]!, a.centre), toAngle: 0, points: seg });
    }
  }
  for (const h of houses.values()) h.exits.sort((x, y) => x.angle - y.angle || (x.to ?? "").localeCompare(y.to ?? ""));
  return { districtId, houses, tiles: tileSet };
}

/** Ring points from angle a0 to a1 (excluding a0), the short way unless `turn` (signed radians) is given. */
function arc(centre: P2, a0: number, a1: number, turn?: number): [number, number][] {
  let d = turn ?? Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
  if (turn === undefined && Math.abs(d) < 1e-9) d = 0;
  const n = Math.max(1, Math.ceil(Math.abs(d) / ARC_STEP));
  const out: [number, number][] = [];
  for (let k = 1; k <= n; k++) {
    const a = a0 + (d * k) / n;
    out.push([centre[0] + Math.cos(a) * RING_RADIUS, centre[1] + Math.sin(a) * RING_RADIUS]);
  }
  return out;
}

function capLine(points: readonly P2[], max: number): [number, number][] {
  const out: [number, number][] = [];
  let walked = 0;
  for (const p of points) {
    if (out.length > 0) {
      const q = out[out.length - 1]!;
      const step = Math.hypot(p[0] - q[0], p[1] - q[1]);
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
const STRIDE = 0.14;
const TURN_SECONDS = 0.6;

export interface CitizenRoute {
  seed: number;
  centre: [number, number];
  door: [number, number];
  doorAngle: number;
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
}

function hash01(seed: number, salt: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Strolls of one citizen: out along each walkable lane of its house, and two loops around its own ring. */
export function citizenRoute(citizen: Pick<CitizenView, "tile" | "seed" | "houseState">, graph: DistrictGraph): CitizenRoute {
  const centre = tileWorld(citizen.tile);
  const [ox, oz] = faceOffsetFor(citizen.houseState ?? "normal");
  const door: [number, number] = [centre[0] + ox, centre[1] + oz];
  const doorAngle = Math.atan2(oz, ox);
  const node = graph.houses.get(tileKey(citizen.tile));
  const strolls: [number, number][][] = [];
  for (const exit of node?.exits ?? []) strolls.push([door, ...arc(centre, doorAngle, exit.angle), ...capLine(exit.points, MAX_LANE_STROLL)]);
  strolls.push([door, ...arc(centre, doorAngle, doorAngle, 2.2)]);
  strolls.push([door, ...arc(centre, doorAngle, doorAngle, -2.0)]);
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
  out.forEach((l, k) => (period += (2 * l.length) / speed + spotPause[k]! + doorPause[k]!));
  return { seed, centre, door, doorAngle, out, back, spotPause, doorPause, speed, period, phase: hash01(seed, 3) * period };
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

function timelineAt(route: CitizenRoute, tMs: number, out: TimelinePoint): TimelinePoint {
  let u = (((tMs / 1000 + route.phase) % route.period) + route.period) % route.period;
  for (let k = 0; k < route.out.length; k++) {
    const walk = route.out[k]!.length / route.speed;
    const parts: [Segment, number][] = [["out", walk], ["spot", route.spotPause[k]!], ["back", walk], ["door", route.doorPause[k]!]];
    for (const [seg, d] of parts) {
      if (u < d || (k === route.out.length - 1 && seg === "door")) {
        out.k = k;
        out.seg = seg;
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
  const p = timelineAt(route, tMs, { k: 0, seg: "door", local: 0, left: 0 });
  if (p.seg === "door") return tMs;
  const walk = route.out[p.k]!.length / route.speed;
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
  bob: number;
  scale: number;
  visible: boolean;
  /** Head turn for glancing around, -1 to 1 (shifts the face sideways). */
  look: number;
}

export const newPose = (): CitizenPose => ({ x: 0, y: PATH_Y, z: 0, heading: 0, bob: 0, scale: 1, visible: true, look: 0 });

interface Home {
  line: Line | null;
  inside: boolean;
}

const scratchSample: Sample = { x: 0, z: 0, dx: 0, dz: 1 };
const scratchTimeline: TimelinePoint = { k: 0, seg: "door", local: 0, left: 0 };

const lerpAngle = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * Math.min(Math.max(t, 0), 1);
const headingOf = (dx: number, dz: number, fallback: number): number => (Math.abs(dx) + Math.abs(dz) < 1e-9 ? fallback : Math.atan2(dx, dz));
const walkBob = (s: number): number => Math.abs(Math.sin((Math.PI * s) / STRIDE)) * WALK_BOB;
const limpBob = (s: number): number => walkBob(s) * (Math.floor(s / STRIDE) % 2 === 1 ? 0.35 : 1);
/** Uneven limp: distance after `tau` seconds at average speed v; its speed swings but never stops. */
const limpDistance = (v: number, tau: number): number => v * tau + ((0.3 * v) / (Math.PI * 2.8)) * Math.sin(Math.PI * 2.8 * tau);

function atDoor(route: CitizenRoute, out: CitizenPose): void {
  out.x = route.door[0];
  out.z = route.door[1];
  out.heading = 0;
}

function onLine(line: Line, s: number, out: CitizenPose): void {
  sampleLine(line, s, scratchSample);
  out.x = scratchSample.x;
  out.z = scratchSample.z;
  out.heading = headingOf(scratchSample.dx, scratchSample.dz, out.heading);
}

function strollPose(route: CitizenRoute, tMs: number, out: CitizenPose, home?: Home): void {
  const p = timelineAt(route, tMs, scratchTimeline);
  const line = route.out[p.k]!;
  const back = route.back[p.k]!;
  const s = p.local * route.speed;
  if (p.seg === "out") {
    onLine(line, s, out);
    out.bob = walkBob(s);
    if (home) home.line = subLine(back, line.length - s, back.length);
  } else if (p.seg === "spot") {
    onLine(line, line.length, out);
    const outHeading = out.heading;
    // Turn around, then glance about before walking back.
    out.heading = lerpAngle(outHeading, outHeading + Math.PI, p.local / TURN_SECONDS);
    out.look = Math.sin(p.local * 2.3 + route.seed) * Math.min(1, p.local / TURN_SECONDS) * 0.6;
    if (home) home.line = back;
  } else if (p.seg === "back") {
    onLine(back, s, out);
    out.bob = walkBob(s);
    if (home) home.line = subLine(back, s, back.length);
  } else {
    onLine(back, back.length, out);
    const arrive = out.heading;
    atDoor(route, out);
    const next = route.out[(p.k + 1) % route.out.length]!;
    sampleLine(next, 0, scratchSample);
    const leave = headingOf(scratchSample.dx, scratchSample.dz, 0);
    out.heading = p.left < TURN_SECONDS ? lerpAngle(0, leave, 1 - p.left / TURN_SECONDS) : lerpAngle(arrive, 0, p.local / TURN_SECONDS);
    if (home) home.line = null;
  }
}

function evaluate(route: CitizenRoute, st: MotionState, tMs: number, out: CitizenPose, home?: Home): void {
  out.y = PATH_Y;
  out.bob = 0;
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
    const v = st.mood === "sick" ? route.speed * SICK_SPEED_FACTOR : st.mood === "huddle" ? SCURRY_SPEED : route.speed;
    const dur = st.home.length / v;
    if (e < dur) {
      const s = st.mood === "sick" ? Math.min(limpDistance(v, e), st.home.length) : v * e;
      onLine(st.home, s, out);
      out.bob = st.mood === "sick" ? limpBob(s) : walkBob(s);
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
    const travel = g.line.length / TROT_SPEED;
    if (e < travel) {
      const s = e * TROT_SPEED;
      onLine(g.line, s, out);
      out.bob = walkBob(s);
      if (home) home.line = subLine(g.rev, g.line.length - s, g.rev.length);
      return;
    }
    e -= travel;
    if (e < GATHER_MS / 1000) {
      onLine(g.line, g.line.length, out);
      out.heading = headingOf(g.lantern[0] - out.x, g.lantern[1] - out.z, 0);
      out.bob = Math.abs(Math.sin(tSec * 6.5 + (route.seed % 13))) * GATHER_HOP;
      if (home) home.line = g.rev;
      return;
    }
    e -= GATHER_MS / 1000;
    if (e < travel) {
      const s = e * TROT_SPEED;
      onLine(g.rev, s, out);
      out.bob = walkBob(s);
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
 * Pose of a citizen at `tMs`: world x/y/z, heading, bob, scale and visibility. Pure. With reduced
 * motion the citizen stands still at its door, and a Sick citizen is simply inside (an instant cut).
 */
export function citizenPose(route: CitizenRoute, state: MotionState, tMs: number, reducedMotion: boolean, out: CitizenPose = newPose()): CitizenPose {
  if (reducedMotion) {
    atDoor(route, out);
    out.y = PATH_Y;
    out.bob = 0;
    out.look = 0;
    out.visible = state.mood !== "sick";
    out.scale = out.visible ? 1 : 0;
    return out;
  }
  evaluate(route, state, tMs, out);
  return out;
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
export function gatherSpot(lantern: P2, index: number, count: number, houses: readonly P2[]): [number, number] {
  const a = Math.PI * (0.15 + (0.7 * (index + 0.5)) / Math.max(count, 1));
  const r = GATHER_RADIUS + (index % 2) * 0.12;
  let p: [number, number] = [lantern[0] + Math.cos(a) * r, lantern[1] + Math.sin(a) * r];
  for (const h of houses) {
    const d = Math.hypot(p[0] - h[0], p[1] - h[1]);
    const min = HOUSE_FOOTPRINT + 0.03;
    if (d < min && d > 1e-6) p = [h[0] + ((p[0] - h[0]) / d) * min, h[1] + ((p[1] - h[1]) / d) * min];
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
  let pts: [number, number][];
  if (!prev.has(goal)) {
    // No clear way there: celebrate right at the own door.
    pts = [route.door];
  } else {
    const hops: Exit[] = [];
    for (let k = goal; prev.get(k); k = prev.get(k)!.node) hops.unshift(prev.get(k)!.exit);
    pts = [route.door];
    let angle = route.doorAngle;
    let centre: P2 = route.centre;
    for (const hop of hops) {
      pts.push(...arc(centre, angle, hop.angle), ...hop.points);
      centre = graph.houses.get(hop.to!)!.centre;
      angle = hop.toAngle;
    }
    pts.push(...arc(centre, angle, angleOf(spot, centre)), [spot[0], spot[1]]);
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
  houses: [number, number][];
}

/** Paths, walk graphs and a route for every citizen of the view. */
export function walkNetwork(view: Pick<VillageViewModel, "citizens" | "districts">): WalkNetwork {
  const byPath = new Map(view.citizens.map((c) => [c.path, c]));
  const districtTiles = new Map(view.districts.map((d) => [d.id, d.citizenPaths.flatMap((p) => (byPath.has(p) ? [byPath.get(p)!.tile] : []))]));
  const paths = deriveVillagePaths(view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: districtTiles.get(d.id) ?? [] })));
  const houses = view.citizens.map((c) => tileWorld(c.tile));
  const graphs = new Map<string, DistrictGraph>();
  for (const [id, tiles] of districtTiles) graphs.set(id, districtGraph(id, tiles, paths, houses));
  const routes = new Map<string, CitizenRoute>();
  for (const c of view.citizens) {
    const graph = graphs.get(c.districtId) ?? districtGraph(c.districtId, [c.tile], [], houses);
    routes.set(c.path, citizenRoute(c, graph));
  }
  return { routes, graphs, districtTiles, houses };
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
    const spot = gatherSpot(lantern, i, members.length, network.houses);
    out.set(path, gatherPlan(network.routes.get(path)!, byPath.get(path)!.tile, graph, lanternTile, lantern, spot));
  });
  return out;
}
