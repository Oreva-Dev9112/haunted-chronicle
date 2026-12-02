// The Chronicler orb's director (task 23.24): where the orb is, what it is doing and which beam it shows, every frame.
// Pure and deterministic: no three, React, DOM or clock. Times are the R3F clock's ms (as in state/orbWatch.ts) and are
// passed in; every random choice is a hash of the seed and a counter (stormRandom). Allocation-free per frame: state,
// context and output are plain mutable objects built once; `orbStep` writes into them.
//
// Acts, by priority (a higher one interrupts a lower one, an equal or lower one waits its turn):
//   zap (5)    a newly sick house: fly there within 1.2 s, a short crackling red beam, then the lightning strike lands
//   focus (4)  the MCP root cause: fly to the file and hold a wide pale spotlight for 5 s
//   heal (3)   a healed Citizen: visit it, a soft gold beam for 1.5 s
//   tomb (2)   a new Tombstone: hover over it for 2 s with a very faint beam
//   stare (1)  every 8-15 s: stand above a random visible Citizen, a narrow pale beam for 2-3 s, the Citizen freezes
//   roam (0)   a slow wandering loop over the village at about twice house height
// "It is finished" overrides all of them: the orb flies back to its perch above the castle and stays there.
import { CASTLE_MODEL } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import type { Tile } from "@core/types";
import type { CitizenView } from "@core/view";
import { heightOf, houseModels } from "./walking";
import { hyp } from "./hyp";
import { tileToWorld } from "./tiles";
import { ORB_BOB, ORB_RADIUS } from "./sceneMath";
import { stormRandom } from "./weather";
import { endStare, ORB_PERCH, startStare } from "../state/orbWatch";
import { queueFind, queueRemove, stampCommands, type OrbCommands } from "../state/orbCommands";

export const ORB_SEED = 0x0b1d5e;

// ---- Timing ------------------------------------------------------------------------------------------------------
/** Gap between the starts of two stares, and a stare's length. */
export const STARE_GAP_MIN_MS = 8000;
export const STARE_GAP_MAX_MS = 15000;
export const STARE_MIN_MS = 2000;
export const STARE_MAX_MS = 3000;
/** The red zap beam lasts this long; the lightning flash lands when it ends. */
export const ZAP_MS = 500;
/** The orb reaches a newly sick house within this long (fast but eased). */
export const ZAP_FLY_MIN_MS = 500;
export const ZAP_FLY_MAX_MS = 1200;
/** The gold beam of a heal, the hover over a new Tombstone, the MCP spotlight. */
export const HEAL_MS = 1500;
export const TOMB_MS = 2000;
export const FOCUS_HOLD_MS = 5000;
/** A heal or Tombstone command older than this is dropped unserved (the orb was busy). */
export const COMMAND_STALE_MS = 15_000;
/** A sick entry whose zap has not started within this long gets its lightning anyway (see StormFx). */
export const SICK_DEADLINE_MS = 2200;
/** The lightning is requested this long before the zap ends (the strike's own flash lead, strikes.SICK_REQUEST_LEAD_MS). */
export const STRIKE_LEAD_MS = 120;

// ---- Motion ------------------------------------------------------------------------------------------------------
/** Roaming speed along the path (world units per second); half of it under reduced motion. */
export const ROAM_SPEED = 0.8;
export const ROAM_SPEED_REDUCED = 0.4;
/** Margin added to the camera keep-out radius when the orb is moved away from the camera. */
export const CAMERA_MARGIN = 0.5;
/** The orb stays this far inside the land edge. */
export const LAND_MARGIN = 1;
/** Roof clearance above the castle top: the orb's body, its bob and a gap. */
export const CASTLE_CLEARANCE = 0.15 + ORB_RADIUS + ORB_BOB;

export const ACT_ROAM = 0;
export const ACT_STARE = 1;
export const ACT_TOMB = 2;
export const ACT_HEAL = 3;
export const ACT_FOCUS = 4;
export const ACT_ZAP = 5;
/** Not a priority: the finished orb parked above the castle. */
export const ACT_PERCH = 6;
export type OrbAct = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const BEAM_NONE = 0;
export const BEAM_STARE = 1;
export const BEAM_ZAP = 2;
export const BEAM_HEAL = 3;
export const BEAM_FOCUS = 4;
export const BEAM_TOMB = 5;
export type BeamKind = 0 | 1 | 2 | 3 | 4 | 5;

const PHASE_FLY = 0;
const PHASE_HOLD = 1;

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const smooth = (k: number): number => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---- Roam path ---------------------------------------------------------------------------------------------------
/**
 * A closed, smooth loop around the island centre, r(theta) = rMax * (0.52 + 0.30 sin(2 theta + p1) + 0.14 sin(3 theta + p2)),
 * so it wanders from near the castle out to near the shore and never leaves the circle of radius rMax. A table of
 * cumulative arc length makes the speed constant along the path: position(s) for any s is a binary search and two lerps.
 */
export interface RoamPath {
  seed: number;
  rMax: number;
  p1: number;
  p2: number;
  /** theta of each sample and the arc length up to it (N + 1 entries, the last closes the loop). */
  theta: Float64Array;
  cum: Float64Array;
  length: number;
  /** Where on the loop the orb is at time 0 (world units of arc length). */
  offset: number;
}
const ROAM_SAMPLES = 720;
const radiusAt = (rp: { rMax: number; p1: number; p2: number }, th: number): number => rp.rMax * (0.62 + 0.22 * Math.sin(2 * th + rp.p1) + 0.1 * Math.sin(3 * th + rp.p2));
export function buildRoamPath(seed: number, rMax: number): RoamPath {
  const p1 = stormRandom(seed, 0, 81) * Math.PI * 2;
  const p2 = stormRandom(seed, 0, 82) * Math.PI * 2;
  const theta = new Float64Array(ROAM_SAMPLES + 1);
  const cum = new Float64Array(ROAM_SAMPLES + 1);
  const rp = { rMax, p1, p2 };
  let px = 0;
  let pz = 0;
  let len = 0;
  for (let i = 0; i <= ROAM_SAMPLES; i++) {
    const th = (i / ROAM_SAMPLES) * Math.PI * 2;
    const r = radiusAt(rp, th);
    const x = r * Math.cos(th);
    const z = r * Math.sin(th);
    if (i > 0) len += hyp(x - px, z - pz);
    theta[i] = th;
    cum[i] = len;
    px = x;
    pz = z;
  }
  return { seed, rMax, p1, p2, theta, cum, length: len, offset: stormRandom(seed, 0, 83) * len };
}
/** Horizontal position of the roam path after `tMs` at `speed` units per second. Writes x/z into `out`. */
export function roamAt(rp: RoamPath, tMs: number, speed: number, out: { x: number; z: number }): void {
  const s = mod(rp.offset + (tMs / 1000) * speed, rp.length);
  let lo = 0;
  let hi = ROAM_SAMPLES;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rp.cum[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const seg = rp.cum[hi]! - rp.cum[lo]!;
  const f = seg > 0 ? (s - rp.cum[lo]!) / seg : 0;
  const th = rp.theta[lo]! + (rp.theta[hi]! - rp.theta[lo]!) * f;
  const r = radiusAt(rp, th);
  out.x = r * Math.cos(th);
  out.z = r * Math.sin(th);
}

// ---- Context -----------------------------------------------------------------------------------------------------
/** What the orb knows about the village. Built once per view (`buildOrbCtx`); the live fields are written each frame. */
export interface OrbCtx {
  seed: number;
  reduced: boolean;
  /** False on the Low tier: the orb moves and acts but draws no beams. */
  beams: boolean;
  finished: boolean;
  /** Roaming altitude (twice the tallest house) and the altitude over the castle top. */
  roamY: number;
  castleX: number;
  castleZ: number;
  castleY: number;
  /** Radius (world units) of the land the orb may roam over. */
  landRadius: number;
  roam: RoamPath;
  n: number;
  index: Map<string, number>;
  /** Paths in citizen order (the Villagers' order). */
  paths: string[];
  houseX: Float32Array;
  houseZ: Float32Array;
  houseH: Float32Array;
  /** 1 for a Sick citizen. */
  sick: Uint8Array;
  tombs: Map<string, { x: number; z: number }>;
  /** Live citizen positions (the Villagers write them every frame) and whether each stands outdoors. */
  villX: ArrayLike<number>;
  villZ: ArrayLike<number>;
  villVisible: ArrayLike<number>;
  /** Live camera position and the keep-out radius around the orb (valid when camValid). */
  camValid: boolean;
  camX: number;
  camY: number;
  camZ: number;
  keepR: number;
  /** Wall time, only to drop a stale focus request. */
  wallMs: number;
}

export interface OrbWorldInput {
  citizens: readonly Pick<CitizenView, "path" | "seed" | "houseModel" | "districtId" | "houseState" | "tile" | "face" | "expression">[];
  tombstones: readonly { path: string; tile: Tile }[];
  /** Island radius in tiles (camera.islandRadiusOf). */
  radius: number;
}
const isSick = (c: { face: string; expression: string }): boolean => c.face === "sick" || c.expression === "sick";
/** Where a tile's centre is in the world. */
const centre = (t: Tile): [number, number] => tileToWorld(t);
const roamCache = new Map<string, RoamPath>();
function roamFor(seed: number, rMax: number): RoamPath {
  const key = `${seed}:${rMax.toFixed(3)}`;
  let rp = roamCache.get(key);
  if (!rp) {
    if (roamCache.size > 16) roamCache.clear();
    rp = buildRoamPath(seed, rMax);
    roamCache.set(key, rp);
  }
  return rp;
}

export function buildOrbCtx(world: OrbWorldInput, seed = ORB_SEED, reduced = false, beams = true, finished = false): OrbCtx {
  const models = houseModels(world.citizens);
  let tallest = 0;
  for (const m of models.values()) tallest = Math.max(tallest, heightOf(m));
  const roamY = 2 * (tallest > 0 ? tallest : 1.29);
  const castleTop = heightOf(CASTLE_MODEL);
  const [castleX, castleZ] = centre(CASTLE_TILE);
  const n = world.citizens.length;
  const index = new Map<string, number>();
  const houseX = new Float32Array(n);
  const houseZ = new Float32Array(n);
  const houseH = new Float32Array(n);
  const sick = new Uint8Array(n);
  world.citizens.forEach((c, i) => {
    index.set(c.path, i);
    const [x, z] = centre(c.tile);
    houseX[i] = x;
    houseZ[i] = z;
    houseH[i] = heightOf(models.get(c.path)!);
    sick[i] = isSick(c) ? 1 : 0;
  });
  const tombs = new Map<string, { x: number; z: number }>();
  for (const t of world.tombstones) {
    const [x, z] = centre(t.tile);
    tombs.set(t.path, { x, z });
  }
  const landRadius = Math.max(world.radius, 2) * 2;
  const rMax = Math.max(landRadius - LAND_MARGIN, 2);
  return {
    seed,
    reduced,
    beams,
    finished,
    roamY,
    castleX,
    castleZ,
    castleY: Math.max(roamY, castleTop + CASTLE_CLEARANCE),
    landRadius,
    roam: roamFor(seed, rMax),
    n,
    index,
    paths: world.citizens.map((c) => c.path),
    houseX,
    houseZ,
    houseH,
    sick,
    tombs,
    villX: new Float32Array(n),
    villZ: new Float32Array(n),
    villVisible: new Uint8Array(n),
    camValid: false,
    camX: 0,
    camY: 0,
    camZ: 0,
    keepR: 0,
    wallMs: 0,
  };
}

// ---- State and output --------------------------------------------------------------------------------------------
export interface OrbState {
  started: boolean;
  /** The orb's own position (before the camera push). */
  x: number;
  y: number;
  z: number;
  act: OrbAct;
  phase: number;
  /** The leg being flown: from where, when it began and how long it takes. */
  legX: number;
  legY: number;
  legZ: number;
  legStart: number;
  legDur: number;
  holdStart: number;
  holdEnd: number;
  /** The act's subject: file path, its citizen index (-1: none) and a fixed point (house or Tombstone). */
  path: string;
  index: number;
  fixedX: number;
  fixedZ: number;
  fixedH: number;
  nextStareAt: number;
  stareCount: number;
  /** The current destination (written by `destination`). */
  scratchX: number;
  scratchZ: number;
}
export function newOrbState(): OrbState {
  return {
    started: false, x: ORB_PERCH.x, y: ORB_PERCH.y, z: ORB_PERCH.z, act: ACT_ROAM, phase: PHASE_FLY, legX: ORB_PERCH.x, legY: ORB_PERCH.y, legZ: ORB_PERCH.z, legStart: 0, legDur: 1,
    holdStart: 0, holdEnd: 0, path: "", index: -1, fixedX: 0, fixedZ: 0, fixedH: 0, nextStareAt: 0, stareCount: 0, scratchX: 0, scratchZ: 0,
  };
}
export interface OrbOut {
  /** The orb's position to draw (after the camera push), without the bob. */
  x: number;
  y: number;
  z: number;
  act: OrbAct;
  beam: BeamKind;
  /** 0..1 strength of the beam (its fades). */
  amount: number;
  /** Zap beam: jagged and flickering (never under reduced motion). */
  crackle: boolean;
  /** Where the beam ends (and what the orb looks at). */
  tx: number;
  ty: number;
  tz: number;
}
export const newOrbOut = (): OrbOut => ({ x: ORB_PERCH.x, y: ORB_PERCH.y, z: ORB_PERCH.z, act: ACT_ROAM, beam: BEAM_NONE, amount: 0, crackle: false, tx: 0, ty: 0, tz: 0 });

/** Delay (ms) of the next stare after the one that began now: 8-15 s, seeded by the stare's number. */
export const stareGapMs = (seed: number, count: number): number => STARE_GAP_MIN_MS + stormRandom(seed, count, 72) * (STARE_GAP_MAX_MS - STARE_GAP_MIN_MS);
export const stareLengthMs = (seed: number, count: number): number => STARE_MIN_MS + stormRandom(seed, count, 73) * (STARE_MAX_MS - STARE_MIN_MS);

// ---- Targets -----------------------------------------------------------------------------------------------------
/** Altitude of the orb at (x, z): the roaming altitude, higher over the castle (smooth) so it clears the roof. */
export function altitudeAt(ctx: Pick<OrbCtx, "roamY" | "castleX" | "castleZ" | "castleY">, x: number, z: number): number {
  if (ctx.castleY <= ctx.roamY) return ctx.roamY;
  const d = hyp(x - ctx.castleX, z - ctx.castleZ);
  const k = 1 - smooth((d - 1.3) / (3.6 - 1.3));
  return ctx.roamY + (ctx.castleY - ctx.roamY) * k;
}

/** Index of the Citizen to stare at: a visible healthy one from a seeded start, else a visible sick one, else -1. */
export function pickStareTarget(ctx: OrbCtx, count: number): number {
  const n = ctx.n;
  if (n === 0) return -1;
  const start = Math.floor(stormRandom(ctx.seed, count, 74) * n) % n;
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++) {
      const i = (start + j) % n;
      if (ctx.villVisible[i] === 1 && (pass === 1 || ctx.sick[i] === 0)) return i;
    }
  }
  return -1;
}

const tmp = { x: 0, z: 0 };
/** The point the orb flies to for its current act (its own position when it must hold still), written to s.scratchX/Z and returned as y. */
function destination(s: OrbState, ctx: OrbCtx, nowMs: number): number {
  switch (s.act) {
    case ACT_PERCH:
      s.scratchX = ORB_PERCH.x;
      s.scratchZ = ORB_PERCH.z;
      return ORB_PERCH.y;
    case ACT_STARE:
    case ACT_HEAL:
      if (s.index >= 0 && ctx.villVisible[s.index] === 1) {
        s.scratchX = ctx.villX[s.index]!;
        s.scratchZ = ctx.villZ[s.index]!;
      } else {
        s.scratchX = s.fixedX;
        s.scratchZ = s.fixedZ;
      }
      return ctx.roamY;
    case ACT_ZAP:
    case ACT_FOCUS:
    case ACT_TOMB:
      s.scratchX = s.fixedX;
      s.scratchZ = s.fixedZ;
      return ctx.roamY;
    default:
      roamAt(ctx.roam, nowMs, ctx.reduced ? ROAM_SPEED_REDUCED : ROAM_SPEED, tmp);
      s.scratchX = tmp.x;
      s.scratchZ = tmp.z;
      return ctx.roamY;
  }
}

function legMs(act: OrbAct, dist: number): number {
  switch (act) {
    case ACT_ZAP:
      return clamp((dist / 22) * 1000, ZAP_FLY_MIN_MS, ZAP_FLY_MAX_MS);
    case ACT_FOCUS:
      return clamp((dist / 4) * 1000, 900, 2500);
    case ACT_HEAL:
      return clamp((dist / 3.5) * 1000, 700, 2200);
    case ACT_TOMB:
      return clamp((dist / 3.5) * 1000, 800, 2500);
    case ACT_STARE:
      return clamp((dist / 3) * 1000, 800, 3000);
    case ACT_PERCH:
      return clamp((dist / 2.5) * 1000, 1500, 5000);
    default:
      return clamp((dist / 3) * 1000, 800, 3000);
  }
}
function holdMs(s: OrbState, ctx: OrbCtx): number {
  switch (s.act) {
    case ACT_ZAP:
      return ZAP_MS;
    case ACT_FOCUS:
      return FOCUS_HOLD_MS;
    case ACT_HEAL:
      return HEAL_MS;
    case ACT_TOMB:
      return TOMB_MS;
    case ACT_STARE:
      return stareLengthMs(ctx.seed, s.stareCount - 1);
    default:
      return 0;
  }
}

/** Starts a leg from where the orb is to the destination of its (new) act. */
function startLeg(s: OrbState, ctx: OrbCtx, nowMs: number): void {
  const y = destination(s, ctx, nowMs);
  s.legX = s.x;
  s.legY = s.y;
  s.legZ = s.z;
  s.legStart = nowMs;
  s.legDur = legMs(s.act, hyp(s.scratchX - s.x, y - s.y, s.scratchZ - s.z));
  s.phase = PHASE_FLY;
}

function setAct(s: OrbState, act: OrbAct, nowMs: number, ctx: OrbCtx): void {
  if (s.act === ACT_STARE && act !== ACT_STARE) endStare();
  s.act = act;
  startLeg(s, ctx, nowMs);
}

/** Back to roaming from wherever the orb is. */
function endAct(s: OrbState, nowMs: number, ctx: OrbCtx): void {
  s.path = "";
  s.index = -1;
  setAct(s, ACT_ROAM, nowMs, ctx);
  s.phase = PHASE_FLY;
}

function wake(s: OrbState, nowMs: number, ctx: OrbCtx): void {
  s.started = true;
  s.x = ORB_PERCH.x;
  s.y = ORB_PERCH.y;
  s.z = ORB_PERCH.z;
  s.act = ACT_ROAM;
  s.stareCount = 0;
  s.nextStareAt = nowMs + stareGapMs(ctx.seed, 0);
  startLeg(s, ctx, nowMs);
}
/** The orb is not on screen (Cozy view): the next frame it is shown starts again from the perch. */
export function sleepOrb(s: OrbState): void {
  s.started = false;
  s.act = ACT_ROAM;
  s.path = "";
  s.index = -1;
  endStare();
}

// ---- Commands ----------------------------------------------------------------------------------------------------
/** Highest act waiting for the orb (above `above`), dropping stale heal/Tombstone commands and unknown houses. */
function wantedAct(s: OrbState, cmds: OrbCommands, nowMs: number, ctx: OrbCtx): OrbAct {
  const sq = cmds.sick;
  for (let i = 0; i < sq.n; i++) {
    if (sq.taken[i] === 1 || sq.atMs[i]! < 0) continue;
    if (!ctx.index.has(sq.path[i]!)) {
      // No house for it (deleted since): nothing to zap, the strike goes ahead at once.
      sq.taken[i] = 1;
      sq.landMs[i] = nowMs;
      continue;
    }
    return ACT_ZAP;
  }
  if (cmds.focusPath !== "") {
    if (ctx.wallMs - cmds.focusWallMs > 3000 || (!ctx.index.has(cmds.focusPath) && !ctx.tombs.has(cmds.focusPath))) {
      cmds.focusPath = "";
    } else return ACT_FOCUS;
  }
  const hq = cmds.heal;
  while (hq.n > 0 && (nowMs - hq.atMs[0]! > COMMAND_STALE_MS || !ctx.index.has(hq.path[0]!)) && hq.atMs[0]! >= 0) queueRemove(hq, 0);
  if (hq.n > 0 && hq.atMs[0]! >= 0) return ACT_HEAL;
  const tq = cmds.tomb;
  while (tq.n > 0 && (nowMs - tq.atMs[0]! > COMMAND_STALE_MS || !ctx.tombs.has(tq.path[0]!)) && tq.atMs[0]! >= 0) queueRemove(tq, 0);
  if (tq.n > 0 && tq.atMs[0]! >= 0) return ACT_TOMB;
  return ACT_ROAM;
}

function beginAct(s: OrbState, act: OrbAct, cmds: OrbCommands, nowMs: number, ctx: OrbCtx): void {
  if (act === ACT_ZAP) {
    const q = cmds.sick;
    for (let i = 0; i < q.n; i++) {
      if (q.taken[i] === 1 || !ctx.index.has(q.path[i]!)) continue;
      q.taken[i] = 1;
      s.path = q.path[i]!;
      break;
    }
    s.index = ctx.index.get(s.path) ?? -1;
    s.fixedX = ctx.houseX[s.index]!;
    s.fixedZ = ctx.houseZ[s.index]!;
    s.fixedH = ctx.houseH[s.index]!;
  } else if (act === ACT_FOCUS) {
    s.path = cmds.focusPath;
    cmds.focusPath = "";
    const i = ctx.index.get(s.path);
    const tomb = ctx.tombs.get(s.path);
    s.index = -1;
    s.fixedH = 0;
    if (i !== undefined) {
      s.fixedX = ctx.houseX[i]!;
      s.fixedZ = ctx.houseZ[i]!;
    } else {
      s.fixedX = tomb!.x;
      s.fixedZ = tomb!.z;
    }
  } else if (act === ACT_HEAL) {
    s.path = cmds.heal.path[0]!;
    queueRemove(cmds.heal, 0);
    s.index = ctx.index.get(s.path) ?? -1;
    s.fixedX = ctx.houseX[s.index]!;
    s.fixedZ = ctx.houseZ[s.index]!;
    s.fixedH = ctx.houseH[s.index]!;
  } else if (act === ACT_TOMB) {
    s.path = cmds.tomb.path[0]!;
    queueRemove(cmds.tomb, 0);
    const t = ctx.tombs.get(s.path)!;
    s.index = -1;
    s.fixedX = t.x;
    s.fixedZ = t.z;
    s.fixedH = 0;
  }
  setAct(s, act, nowMs, ctx);
}

function tryStare(s: OrbState, nowMs: number, ctx: OrbCtx, cmds: OrbCommands): void {
  cmds.stareNow = false;
  const i = pickStareTarget(ctx, s.stareCount);
  if (i < 0) {
    s.nextStareAt = nowMs + 1000;
    return;
  }
  s.stareCount++;
  s.nextStareAt = nowMs + stareGapMs(ctx.seed, s.stareCount);
  s.path = ctx.paths[i] ?? "";
  s.index = i;
  s.fixedX = ctx.houseX[i]!;
  s.fixedZ = ctx.houseZ[i]!;
  s.fixedH = ctx.houseH[i]!;
  setAct(s, ACT_STARE, nowMs, ctx);
}

// ---- Moving ------------------------------------------------------------------------------------------------------
function enterHold(s: OrbState, cmds: OrbCommands, nowMs: number, ctx: OrbCtx): void {
  s.phase = PHASE_HOLD;
  s.holdStart = nowMs;
  s.holdEnd = nowMs + holdMs(s, ctx);
  if (s.act === ACT_STARE) startStare(s.path, nowMs, s.holdEnd - nowMs);
  else if (s.act === ACT_ZAP) {
    // The lightning flash lands as the zap ends.
    const i = queueFind(cmds.sick, s.path);
    if (i >= 0) cmds.sick.landMs[i] = nowMs + ZAP_MS - STRIKE_LEAD_MS;
  }
}

function moveOrb(s: OrbState, cmds: OrbCommands, nowMs: number, ctx: OrbCtx): void {
  const y = destination(s, ctx, nowMs);
  let k = (nowMs - s.legStart) / s.legDur;
  if (s.act !== ACT_ROAM && s.phase === PHASE_FLY && k >= 1) {
    // Arrived: the act's hold begins.
    if (s.act === ACT_PERCH) s.phase = PHASE_HOLD;
    else enterHold(s, cmds, nowMs, ctx);
  }
  if (s.phase === PHASE_HOLD || k >= 1) k = 1;
  const e = smooth(k);
  s.x = s.legX + (s.scratchX - s.legX) * e;
  s.z = s.legZ + (s.scratchZ - s.legZ) * e;
  s.y = s.legY + (y - s.legY) * e;
  if (s.act !== ACT_PERCH) {
    const floor = altitudeAt(ctx, s.x, s.z);
    if (s.y < floor) s.y = floor;
  }
}

/**
 * Moves `o` away from the camera so it is at least `r` from (cx, cy, cz): sideways at its own height when it can (it keeps
 * its altitude), up when the shore stops it. Never moves the camera. Pure; returns whether it moved the orb.
 */
export function pushFromCamera(o: { x: number; y: number; z: number }, cx: number, cy: number, cz: number, r: number, bound: number): boolean {
  const dx = o.x - cx;
  const dy = o.y - cy;
  const dz = o.z - cz;
  if (dx * dx + dy * dy + dz * dz >= r * r) return false;
  const need = Math.sqrt(Math.max(r * r - dy * dy, 0)) * (1 + 1e-9) + 1e-9;
  const h = hyp(dx, dz);
  const ux = h > 1e-6 ? dx / h : 1;
  const uz = h > 1e-6 ? dz / h : 0;
  let nx = cx + ux * need;
  let nz = cz + uz * need;
  const rad = hyp(nx, nz);
  if (rad > bound) {
    nx = (nx / rad) * bound;
    nz = (nz / rad) * bound;
    const hd = hyp(nx - cx, nz - cz);
    if (hd < need) o.y = Math.max(o.y, cy + Math.sqrt(Math.max(r * r - hd * hd, 0)) * (1 + 1e-9) + 1e-9);
  }
  o.x = nx;
  o.z = nz;
  return true;
}

// ---- Beam --------------------------------------------------------------------------------------------------------
/** Envelope 0..1 of a beam `age` ms into a hold of `dur` ms. Steady fades only; the zap is the quickest. */
export function beamEnvelope(act: OrbAct, age: number, dur: number): number {
  if (!(dur > 0) || age < 0 || age > dur) return 0;
  if (act === ACT_HEAL) return Math.sin((Math.PI * age) / dur) ** 2;
  const fade = act === ACT_ZAP ? 60 : act === ACT_FOCUS ? 400 : 250;
  return Math.min(smooth(age / fade), smooth((dur - age) / fade));
}
/** Share of full strength: the Tombstone hover is a very faint beam. */
export const TOMB_BEAM_STRENGTH = 0.28;

function writeBeam(s: OrbState, ctx: OrbCtx, nowMs: number, out: OrbOut): void {
  out.beam = BEAM_NONE;
  out.amount = 0;
  out.crackle = false;
  // The eyes look at the subject of the act; roaming, they look ahead along the path.
  out.tx = s.scratchX;
  out.ty = 0;
  out.tz = s.scratchZ;
  if (s.phase !== PHASE_HOLD || s.act === ACT_ROAM || s.act === ACT_PERCH) return;
  const i = s.index;
  let beam: BeamKind = BEAM_NONE;
  let tx = s.fixedX;
  let tz = s.fixedZ;
  let ty = 0;
  switch (s.act) {
    case ACT_STARE:
    case ACT_HEAL:
      beam = s.act === ACT_STARE ? BEAM_STARE : BEAM_HEAL;
      if (i >= 0 && ctx.villVisible[i] === 1) {
        tx = ctx.villX[i]!;
        tz = ctx.villZ[i]!;
      }
      ty = 0.3;
      break;
    case ACT_ZAP:
      beam = BEAM_ZAP;
      ty = s.fixedH * 0.55;
      break;
    case ACT_FOCUS:
      beam = BEAM_FOCUS;
      break;
    default:
      beam = BEAM_TOMB;
      break;
  }
  out.tx = tx;
  out.ty = ty;
  out.tz = tz;
  if (!ctx.beams) return;
  let amount = beamEnvelope(s.act, nowMs - s.holdStart, s.holdEnd - s.holdStart);
  if (s.act === ACT_TOMB) amount *= TOMB_BEAM_STRENGTH;
  if (amount <= 0) return;
  out.beam = beam;
  out.amount = amount;
  out.crackle = s.act === ACT_ZAP && !ctx.reduced;
}

// ---- The step ----------------------------------------------------------------------------------------------------
/**
 * One frame of the orb. `cmds` holds what the scene asked of it (newly sick, healed, new Tombstone, the MCP focus); the
 * step stamps new commands, ends or starts acts by priority, moves the orb and writes where it is and which beam it shows.
 * Calls `startStare`/`endStare` on the shared orbWatch store so the stared-at Citizen freezes and trembles. Allocation-free
 * except the stare pick, which runs once per 8-15 s.
 */
export function orbStep(s: OrbState, cmds: OrbCommands, nowMs: number, ctx: OrbCtx, out: OrbOut): OrbOut {
  stampCommands(cmds, nowMs);
  if (!s.started) wake(s, nowMs, ctx);
  if (ctx.finished) {
    if (s.act !== ACT_PERCH) {
      setAct(s, ACT_PERCH, nowMs, ctx);
      s.path = "";
      s.index = -1;
    }
  } else {
    if (s.act === ACT_PERCH) endAct(s, nowMs, ctx);
    if (s.act !== ACT_ROAM && s.phase === PHASE_HOLD && nowMs >= s.holdEnd) endAct(s, nowMs, ctx);
    // A stared-at Citizen that went indoors ends the stare early.
    if (s.act === ACT_STARE && s.phase === PHASE_HOLD && s.index >= 0 && ctx.villVisible[s.index] !== 1) endAct(s, nowMs, ctx);
    const want = wantedAct(s, cmds, nowMs, ctx);
    if (want > s.act) beginAct(s, want, cmds, nowMs, ctx);
    else if (s.act === ACT_ROAM && (nowMs >= s.nextStareAt || cmds.stareNow)) tryStare(s, nowMs, ctx, cmds);
  }
  moveOrb(s, cmds, nowMs, ctx);
  out.x = s.x;
  out.y = s.y;
  out.z = s.z;
  out.act = s.act;
  writeBeam(s, ctx, nowMs, out);
  if (s.act !== ACT_PERCH && ctx.camValid) pushFromCamera(out, ctx.camX, ctx.camY, ctx.camZ, ctx.keepR + CAMERA_MARGIN, ctx.landRadius - LAND_MARGIN * 0.5);
  return out;
}

