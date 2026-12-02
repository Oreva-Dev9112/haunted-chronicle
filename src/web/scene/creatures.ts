// Creatures of the fever (task 27, requirement 25): spiders on sick houses and bats circling over them.
// Pure and three-free: placement, counts, the heal scatter and the per-frame matrix writers (which fill a
// Float32Array in place and allocate nothing). Everything is derived from the Cursed_View; none of it
// ever touches the World_State. Time is passed in (page clock, ms), so the same inputs give the same result.
import type { VillageViewModel } from "@core/view";
import { tileHeight } from "@core/scenery";
import type { QualityTier } from "../state/quality";
import { hash01 } from "./lifeMath";
import { footprintOf, heightOf, houseModels } from "./walking";
import { hyp } from "./hyp";
import { tileToWorld } from "./tiles";
import { BAT_MIN_CAMERA_DISTANCE } from "./sceneMath";
import { detectHeals } from "./transitions";

// ---- Counts and gates -------------------------------------------------------------------------

/** One more spider every 20 seconds a Citizen stays Sick, at most 6. */
export const SPIDER_STEP_MS = 20_000;
export const SPIDER_MAX = 6;
/** Live spiders over the whole village (300 houses at most, so every house keeps 2 or more). */
export const SPIDER_LIVE_CAP = 600;
/** Instances of the one spider mesh: live spiders plus the ones still scattering. */
export const SPIDER_CAPACITY = 1200;
/** Most bats circling over houses in the whole village. */
export const HOUSE_BAT_CAP = 24;

/** Low and Off show half of everything (Off is as cheap as Low and matches its look). */
const halved = (tier: QualityTier): boolean => tier === "low" || tier === "off";

/** Spiders on a house that has been Sick for `sickForMs`: 1 + 1 per 20 s, at most 6; halved (rounded down, at least 1) on Low and Off. */
export function spiderCount(sickForMs: number, tier: QualityTier): number {
  const ms = sickForMs > 0 ? sickForMs : 0;
  const n = Math.min(SPIDER_MAX, 1 + Math.floor(ms / SPIDER_STEP_MS));
  return halved(tier) ? Math.max(1, Math.floor(n / 2)) : n;
}

/** The creatures exist in the Cursed_View only, and not once the project is finished. */
export const creaturesShown = (view: Pick<VillageViewModel, "mode" | "finished">): boolean => view.mode === "cursed" && !view.finished;

// ---- Spider placement -------------------------------------------------------------------------

export interface SpiderPose {
  /** Offset from the house centre. */
  x: number;
  y: number;
  z: number;
  /** Surface normal (unit): the spider's up axis. */
  nx: number;
  ny: number;
  nz: number;
  /** Turn about the normal. */
  heading: number;
}
export const newSpiderPose = (): SpiderPose => ({ x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, heading: 0 });

/**
 * The hot path keeps a pose in a Float64Array (stores into a typed array never allocate, while a double stored in an
 * object field may box a new number): X, Y, Z, NX, NY, NZ, HEADING. The SpiderPose object API copies from it.
 */
type PoseBuf = Float64Array;
const X = 0;
const Y = 1;
const Z = 2;
const NX = 3;
const NY = 4;
const NZ = 5;
const HEAD = 6;
// Inputs of the hot functions, also in the buffer (doubles passed as arguments to a function that is not inlined are boxed).
const FOOT = 7;
const HEIGHT = 8;
const TSEC = 9;
const AGE = 10;
const OX = 11;
const OY = 12;
const OZ = 13;
const SCALE = 14;
const toObject = (b: PoseBuf, out: SpiderPose): SpiderPose => {
  out.x = b[X]!;
  out.y = b[Y]!;
  out.z = b[Z]!;
  out.nx = b[NX]!;
  out.ny = b[NY]!;
  out.nz = b[NZ]!;
  out.heading = b[HEAD]!;
  return out;
};

/** Share of the house height that is wall; above it the roof rises to the top. */
export const WALL_SHARE = 0.55;
/** Half the wall width as a share of the footprint radius (a square wall whose corners stay inside the footprint circle). */
export const WALL_HALF = 0.68;
/** Distance a spider sits off the surface. */
const SURFACE_GAP = 0.012;
/** Crawl speed along a wall, world units per second. */
export const CRAWL_SPEED = 0.03;
const TAU = Math.PI * 2;

/**
 * Spot of spider `index` of a house with this `seed`, footprint radius and height, at `tSec` seconds.
 * Roughly two in three sit on a wall (low and mid height), the rest on the roof. They crawl slowly and
 * come back to the same spot for the same time. Writes into `out`.
 */
function spotInto(seed: number, index: number, out: PoseBuf): void {
  const foot = out[FOOT]!;
  const height = out[HEIGHT]!;
  const tSec = out[TSEC]!;
  const s = foot * WALL_HALF;
  const wallTop = height * WALL_SHARE;
  const a = hash01(seed, 101 + index * 7);
  const b = hash01(seed, 211 + index * 13);
  const c = hash01(seed, 307 + index * 17);
  const dir = c < 0.5 ? 1 : -1;
  out[HEAD] = a * TAU + Math.sin(tSec * 0.4 + b * TAU) * 0.35;
  if (b < 0.65) {
    // Wall: walk the square's perimeter (side 0..3), height drifts up and down in the lower wall.
    const raw = a * 4 + (dir * tSec * CRAWL_SPEED) / (s * 2);
    const u = raw - Math.floor(raw / 4) * 4;
    const side = Math.floor(u);
    const f = (u - side) * 2 * s - s;
    const y = height * (0.1 + 0.4 * (0.5 + 0.5 * Math.sin(c * TAU + tSec * 0.12)));
    if (side === 0) {
      out[X] = f;
      out[Z] = s + SURFACE_GAP;
      out[NX] = 0;
      out[NZ] = 1;
    } else if (side === 1) {
      out[X] = s + SURFACE_GAP;
      out[Z] = -f;
      out[NX] = 1;
      out[NZ] = 0;
    } else if (side === 2) {
      out[X] = -f;
      out[Z] = -s - SURFACE_GAP;
      out[NX] = 0;
      out[NZ] = -1;
    } else {
      out[X] = -s - SURFACE_GAP;
      out[Z] = f;
      out[NX] = -1;
      out[NZ] = 0;
    }
    out[Y] = y;
    out[NY] = 0;
    return;
  }
  // Roof: a cone from the eaves (rho 1) to the ridge; the spider circles it slowly.
  const theta = a * TAU + (dir * tSec * CRAWL_SPEED * 2) / Math.max(s, 0.1);
  const rho = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(c * TAU + tSec * 0.07));
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const rise = height - wallTop;
  const k = rise / s;
  out[X] = rho * s * ct;
  out[Z] = rho * s * st;
  out[Y] = wallTop + rise * (1 - rho) + SURFACE_GAP;
  const len = Math.sqrt(k * k + 1);
  out[NX] = (k * ct) / len;
  out[NY] = 1 / len;
  out[NZ] = (k * st) / len;
}

export function spiderSpot(seed: number, index: number, foot: number, height: number, tSec: number, out: SpiderPose): SpiderPose {
  BUF[FOOT] = foot;
  BUF[HEIGHT] = height;
  BUF[TSEC] = tSec;
  spotInto(seed, index, BUF);
  return toObject(BUF, out);
}

const BUF: PoseBuf = new Float64Array(15);

// ---- Scatter on heal --------------------------------------------------------------------------

/** A healed house's spiders run off and are gone this many seconds later. */
export const SCATTER_SECONDS = 1.5;
/** Outward speed (world units per second) and how fast they drop. */
export const SCATTER_SPEED = 0.9;
export const SCATTER_FALL = 0.5;
/** Fully visible until this age, then fading out. */
const SCATTER_FADE_FROM = 0.5;

/** Visibility 1 → 0 of a scattering spider (it is drawn at this scale, so 0 is gone). */
export function scatterAlpha(ageSec: number): number {
  if (!(ageSec > 0)) return 1;
  if (ageSec >= SCATTER_SECONDS) return 0;
  if (ageSec <= SCATTER_FADE_FROM) return 1;
  return (SCATTER_SECONDS - ageSec) / (SCATTER_SECONDS - SCATTER_FADE_FROM);
}

/**
 * Pose of a scattering spider `ageSec` after the heal: starts where it was at `frozenSec`, then runs
 * outward from the house centre and down (never below the ground). Writes into `out`.
 */
function scatterInto(seed: number, index: number, out: PoseBuf): void {
  const ageSec = out[AGE]!;
  spotInto(seed, index, out);
  const age = ageSec > 0 ? Math.min(ageSec, SCATTER_SECONDS) : 0;
  let r = hyp(out[X], out[Z]);
  let dx: number;
  let dz: number;
  if (r < 1e-4) {
    const ang = hash01(seed, 401 + index) * TAU;
    dx = Math.cos(ang);
    dz = Math.sin(ang);
    r = 0;
  } else {
    dx = out[X] / r;
    dz = out[Z] / r;
  }
  const run = age * SCATTER_SPEED;
  out[X] = dx * (r + run);
  out[Z] = dz * (r + run);
  const y = out[Y] - age * (SCATTER_FALL + 1.2 * age);
  out[Y] = y > 0 ? y : 0;
  out[HEAD] += age * 6;
}

export function scatterSpot(seed: number, index: number, foot: number, height: number, frozenSec: number, ageSec: number, out: SpiderPose): SpiderPose {
  BUF[FOOT] = foot;
  BUF[HEIGHT] = height;
  BUF[TSEC] = frozenSec;
  BUF[AGE] = ageSec;
  scatterInto(seed, index, BUF);
  return toObject(BUF, out);
}

// ---- Tracking Sick houses in page memory ------------------------------------------------------

export interface SpiderHouse {
  path: string;
  x: number;
  y: number;
  z: number;
  foot: number;
  height: number;
  seed: number;
  /** Page-clock time (ms) the Citizen was first seen Sick in this page. */
  sinceMs: number;
}
export interface ScatterGroup {
  x: number;
  y: number;
  z: number;
  foot: number;
  height: number;
  seed: number;
  count: number;
  startMs: number;
}
export interface SpiderTracker {
  sick: Map<string, SpiderHouse>;
  /** The values of `sick` as an array, for allocation-free iteration each frame. */
  list: SpiderHouse[];
  scatter: ScatterGroup[];
}
export const newSpiderTracker = (): SpiderTracker => ({ sick: new Map(), list: [], scatter: [] });

/**
 * Called when the view changes (not per frame). Cozy views leave everything alone (they never carry
 * the real state). A finished Cursed_View clears it all. Otherwise: Citizens newly Sick start their
 * clock at `nowMs`; Citizens that went Sick → healthy between `prev` and `view` (detectHeals, so never
 * on the first view, a Preview switch or the JINX swap) leave a scatter group (none with reduced
 * motion: they vanish at once); anything no longer Sick is forgotten.
 */
export function observeSpiders(tr: SpiderTracker, prev: VillageViewModel | null, view: VillageViewModel, nowMs: number, tier: QualityTier, reducedMotion: boolean): void {
  if (view.mode !== "cursed") return;
  if (view.finished) {
    tr.sick.clear();
    tr.list.length = 0;
    tr.scatter.length = 0;
    return;
  }
  const models = houseModels(view.citizens);
  const sickNow = new Set<string>();
  for (const cz of view.citizens) {
    if (cz.face !== "sick") continue;
    sickNow.add(cz.path);
    const model = models.get(cz.path) ?? -1;
    const [x, z] = tileToWorld(cz.tile);
    const house = tr.sick.get(cz.path);
    if (house) {
      house.x = x;
      house.z = z;
      house.y = tileHeight(cz.tile);
      house.foot = footprintOf(model);
      house.height = heightOf(model);
    } else {
      tr.sick.set(cz.path, { path: cz.path, x, y: tileHeight(cz.tile), z, foot: footprintOf(model), height: heightOf(model), seed: cz.seed, sinceMs: nowMs });
    }
  }
  if (!reducedMotion) {
    for (const path of detectHeals(prev, view)) {
      const h = tr.sick.get(path);
      if (!h) continue;
      tr.scatter.push({ x: h.x, y: h.y, z: h.z, foot: h.foot, height: h.height, seed: h.seed, count: Math.min(spiderCount(nowMs - h.sinceMs, tier), SPIDER_MAX), startMs: nowMs });
    }
  }
  for (const path of [...tr.sick.keys()]) if (!sickNow.has(path)) tr.sick.delete(path);
  tr.list.length = 0;
  for (const h of tr.sick.values()) tr.list.push(h);
}

/** Spiders per house while the village has `houses` Sick houses: the 600 live-spider cap shares out evenly (never below 1). */
export const spidersPerHouseCap = (houses: number): number => (houses > 0 ? Math.max(1, Math.min(SPIDER_MAX, Math.floor(SPIDER_LIVE_CAP / houses))) : SPIDER_MAX);

/** Drops finished scatter groups (their slots are free again). Allocates nothing. */
export function pruneScatter(tr: SpiderTracker, nowMs: number): void {
  for (let i = tr.scatter.length - 1; i >= 0; i--) {
    if ((nowMs - tr.scatter[i]!.startMs) / 1000 >= SCATTER_SECONDS) {
      tr.scatter[i] = tr.scatter[tr.scatter.length - 1]!;
      tr.scatter.pop();
    }
  }
}

// ---- Matrix writers (in place, no allocation) -------------------------------------------------

/** Writes a spider matrix at instance `k`: up axis = the pose normal, turned by the heading, uniformly scaled. */
function writeMatrix(out: Float32Array, k: number, pose: PoseBuf): void {
  const ox = pose[OX]!;
  const oy = pose[OY]!;
  const oz = pose[OZ]!;
  const scale = pose[SCALE]!;
  const nx = pose[NX];
  const ny = pose[NY];
  const nz = pose[NZ];
  // t1 = normalize(ref x n), with ref = world up, or world x when the normal is (nearly) vertical.
  let t1x: number;
  let t1y: number;
  let t1z: number;
  if (ny > 0.95 || ny < -0.95) {
    t1x = 0;
    t1y = -nz;
    t1z = ny; // (1,0,0) x n = (0, -nz, ny)
  } else {
    t1x = nz;
    t1y = 0;
    t1z = -nx; // (0,1,0) x n = (nz, 0, -nx)
  }
  const l1 = hyp(t1x, t1y, t1z) || 1;
  t1x /= l1;
  t1y /= l1;
  t1z /= l1;
  // t2 = n x t1
  const t2x = ny * t1z - nz * t1y;
  const t2y = nz * t1x - nx * t1z;
  const t2z = nx * t1y - ny * t1x;
  const ch = Math.cos(pose[HEAD]);
  const sh = Math.sin(pose[HEAD]);
  // X axis a = ch t1 + sh t2, Z axis = a x n.
  const ax = ch * t1x + sh * t2x;
  const ay = ch * t1y + sh * t2y;
  const az = ch * t1z + sh * t2z;
  const zx = ay * nz - az * ny;
  const zy = az * nx - ax * nz;
  const zz = ax * ny - ay * nx;
  const o = k * 16;
  out[o] = ax * scale;
  out[o + 1] = ay * scale;
  out[o + 2] = az * scale;
  out[o + 3] = 0;
  out[o + 4] = nx * scale;
  out[o + 5] = ny * scale;
  out[o + 6] = nz * scale;
  out[o + 7] = 0;
  out[o + 8] = zx * scale;
  out[o + 9] = zy * scale;
  out[o + 10] = zz * scale;
  out[o + 11] = 0;
  out[o + 12] = ox + pose[X];
  out[o + 13] = oy + pose[Y];
  out[o + 14] = oz + pose[Z];
  out[o + 15] = 1;
}

/** Writes a spider matrix at instance `k` from a pose object: up axis = the pose normal, turned by the heading, uniformly scaled. */
export function writeSpiderMatrix(out: Float32Array, k: number, pose: SpiderPose, ox: number, oy: number, oz: number, scale: number): void {
  BUF[X] = pose.x;
  BUF[Y] = pose.y;
  BUF[Z] = pose.z;
  BUF[NX] = pose.nx;
  BUF[NY] = pose.ny;
  BUF[NZ] = pose.nz;
  BUF[HEAD] = pose.heading;
  BUF[OX] = ox;
  BUF[OY] = oy;
  BUF[OZ] = oz;
  BUF[SCALE] = scale;
  writeMatrix(out, k, BUF);
}

const SCRATCH: PoseBuf = new Float64Array(15);

/**
 * Fills `out` (an instance matrix array of at most SPIDER_CAPACITY instances) with the live spiders and
 * the scattering ones, and returns how many instances were written. Nothing when `show` is false.
 * With reduced motion the spiders sit still (time 0). Allocates nothing.
 */
export function fillSpiders(tr: SpiderTracker, show: boolean, tier: QualityTier, reducedMotion: boolean, nowMs: number, out: Float32Array): number {
  pruneScatter(tr, nowMs);
  if (!show) return 0;
  const cap = out.length >> 4 < SPIDER_CAPACITY ? out.length >> 4 : SPIDER_CAPACITY;
  const tSec = reducedMotion ? 0 : nowMs / 1000;
  const perHouse = spidersPerHouseCap(tr.list.length);
  let n = 0;
  for (let i = 0; i < tr.list.length; i++) {
    const h = tr.list[i]!;
    let count = spiderCount(nowMs - h.sinceMs, tier);
    if (count > perHouse) count = perHouse;
    SCRATCH[FOOT] = h.foot;
    SCRATCH[HEIGHT] = h.height;
    SCRATCH[TSEC] = tSec;
    SCRATCH[OX] = h.x;
    SCRATCH[OY] = h.y;
    SCRATCH[OZ] = h.z;
    SCRATCH[SCALE] = 1;
    for (let j = 0; j < count && n < cap; j++) {
      spotInto(h.seed, j, SCRATCH);
      writeMatrix(out, n++, SCRATCH);
    }
  }
  for (let i = 0; i < tr.scatter.length; i++) {
    const g = tr.scatter[i]!;
    const age = (nowMs - g.startMs) / 1000;
    const alpha = scatterAlpha(age);
    if (alpha <= 0) continue;
    SCRATCH[FOOT] = g.foot;
    SCRATCH[HEIGHT] = g.height;
    SCRATCH[TSEC] = reducedMotion ? 0 : g.startMs / 1000;
    SCRATCH[AGE] = age;
    SCRATCH[OX] = g.x;
    SCRATCH[OY] = g.y;
    SCRATCH[OZ] = g.z;
    SCRATCH[SCALE] = alpha;
    for (let j = 0; j < g.count && n < cap; j++) {
      scatterInto(g.seed, j, SCRATCH);
      writeMatrix(out, n++, SCRATCH);
    }
  }
  return n;
}

// ---- Bats over sick houses --------------------------------------------------------------------

export interface HouseBat {
  x: number;
  y: number;
  z: number;
  /** Height of the house top above its base. */
  top: number;
  /** Circle radius around the house centre. */
  radius: number;
  /** Start angle, and 1 or -1 for the way round. */
  phase: number;
  dir: number;
  seed: number;
}

/** Bats over one Sick house: 2 or 3 by seed, 1 on Low and Off (half, rounded down). */
export function houseBatCount(seed: number, tier: QualityTier): number {
  const n = 2 + ((seed >>> 0) % 2);
  return halved(tier) ? Math.floor(n / 2) : n;
}

/**
 * Bats circling over the Sick houses of a Cursed_View, in citizen order: at most 24 in total (12 on Low and Off),
 * and a house is only added whole, so each Sick house that has bats has 2 or 3 (1 on Low). Empty in Cozy and once finished.
 */
export function houseBatPlan(view: VillageViewModel, tier: QualityTier): HouseBat[] {
  const out: HouseBat[] = [];
  if (!creaturesShown(view)) return out;
  const cap = halved(tier) ? HOUSE_BAT_CAP / 2 : HOUSE_BAT_CAP;
  const models = houseModels(view.citizens);
  for (const c of view.citizens) {
    if (c.face !== "sick") continue;
    const n = houseBatCount(c.seed, tier);
    if (out.length + n > cap) break;
    const model = models.get(c.path) ?? -1;
    const [x, z] = tileToWorld(c.tile);
    const dir = hash01(c.seed, 503) < 0.5 ? 1 : -1;
    const start = hash01(c.seed, 509) * TAU;
    for (let k = 0; k < n; k++) {
      out.push({ x, y: tileHeight(c.tile), z, top: heightOf(model), radius: footprintOf(model) + 0.3 + 0.12 * k, phase: start + (k / n) * TAU, dir, seed: c.seed + k });
    }
  }
  return out;
}

/** Angular speed (rad/s) of the bats circling a house, and the size of those bats. */
export const HOUSE_BAT_SPEED = 0.9;
export const HOUSE_BAT_SCALE = 0.36;
/** Height of a house bat above the house top, and the size of its slow bob. */
export const HOUSE_BAT_LIFT = 0.55;
const BOB = 0.1;

/**
 * Writes matrices of the house bats at instances `first`, `first + 1`, ... of `out`. They circle low above
 * their house; with reduced motion they hold their angle and only bob. A bat closer than the bats' keep-out
 * distance to the camera is pushed straight away from it. Allocates nothing.
 */
export function fillHouseBats(plan: readonly HouseBat[], tSec: number, reducedMotion: boolean, camX: number, camY: number, camZ: number, out: Float32Array, first: number): void {
  const spin = reducedMotion ? 0 : tSec * HOUSE_BAT_SPEED;
  for (let i = 0; i < plan.length; i++) {
    const b = plan[i]!;
    const a = b.phase + b.dir * spin;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let px = b.x + ca * b.radius;
    let py = b.y + b.top + HOUSE_BAT_LIFT + Math.sin(tSec * 1.3 + b.seed) * BOB;
    let pz = b.z + sa * b.radius;
    const dx = px - camX;
    const dy = py - camY;
    const dz = pz - camZ;
    const d = hyp(dx, dy, dz);
    if (d < BAT_MIN_CAMERA_DISTANCE) {
      if (d < 1e-6) {
        px = camX;
        py = camY + BAT_MIN_CAMERA_DISTANCE;
        pz = camZ;
      } else {
        const k = BAT_MIN_CAMERA_DISTANCE / d;
        px = camX + dx * k;
        py = camY + dy * k;
        pz = camZ + dz * k;
      }
    }
    // Face along the circle (tangent); when hovering, keep the heading of the start angle.
    const psi = Math.PI / 2 - Math.atan2(b.dir * ca, -b.dir * sa);
    const c = Math.cos(psi) * HOUSE_BAT_SCALE;
    const s = Math.sin(psi) * HOUSE_BAT_SCALE;
    const o = (first + i) * 16;
    out[o] = c;
    out[o + 1] = 0;
    out[o + 2] = -s;
    out[o + 3] = 0;
    out[o + 4] = 0;
    out[o + 5] = HOUSE_BAT_SCALE;
    out[o + 6] = 0;
    out[o + 7] = 0;
    out[o + 8] = s;
    out[o + 9] = 0;
    out[o + 10] = c;
    out[o + 11] = 0;
    out[o + 12] = px;
    out[o + 13] = py;
    out[o + 14] = pz;
    out[o + 15] = 1;
  }
}
