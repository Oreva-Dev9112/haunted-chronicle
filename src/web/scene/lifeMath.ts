// Pure timing and placement for ambient and spooky life: wisps, chimney smoke, fireflies, fence crows,
// the castle flag, tree sway and water ripples. No three or React imports, so it runs in node tests.
import type { Tile } from "@core/types";
import type { Ambience, VillageViewModel } from "@core/view";
import { edgeSegment, tileHeight, type BorderDetail } from "@core/scenery";
import type { QualityTier } from "../state/quality";
import { decorSpots } from "./sceneMath";
import { tileToWorld } from "./tiles";
import { FULL_WIND, type Wind } from "./wind";

// ---- Budgets ------------------------------------------------------------------------------

export interface ParticleBudget {
  wisps: number;
  smoke: number;
  fireflies: number;
  crows: number;
  bats: number;
  /** Cursed rain: streak count and splash rings. Counted apart from the ambient life (see RAIN_CAP). */
  rain: number;
  splashes: number;
}
/** The ambient life kinds (the rain kinds are not ambient effects). */
export type ParticleKind = Exclude<keyof ParticleBudget, "rain" | "splashes">;

/** Full budget on `high`. The sum stays under PARTICLE_CAP however many files the project has. */
export const HIGH_BUDGET: Readonly<ParticleBudget> = { wisps: 120, smoke: 150, fireflies: 140, crows: 36, bats: 12, rain: 420, splashes: 70 };
export const PARTICLE_CAP = 600;
/** Share of the high budget per tier. `off` keeps a minimal amount. */
export const TIER_SHARE: Readonly<Record<QualityTier, number>> = { high: 1, medium: 0.6, low: 0.3, off: 0.08 };
const TIER_MIN: Readonly<Record<ParticleKind, number>> = { wisps: 6, smoke: 8, fireflies: 8, crows: 3, bats: 3 };
/**
 * Rain is one instanced draw call of thin streaks, so it has its own cap and is not part of the ambient
 * PARTICLE_CAP total. Raindrops: high all, medium about 60%, low about a third, off a handful. Splash rings:
 * none on low and off (they are the costlier overdraw).
 */
export const RAIN_CAP = 500;
export const RAIN_TIER_SHARE: Readonly<Record<QualityTier, number>> = { high: 1, medium: 0.6, low: 1 / 3, off: 0.06 };
export const SPLASH_TIER_SHARE: Readonly<Record<QualityTier, number>> = { high: 1, medium: 0.6, low: 0, off: 0 };

/** Particle counts per kind for a quality tier. Reduced motion gives zero of every kind. */
export function particleBudget(tier: QualityTier, reducedMotion: boolean, rainShare = 1): ParticleBudget {
  const share = TIER_SHARE[tier];
  const out: ParticleBudget = { wisps: 0, smoke: 0, fireflies: 0, crows: 0, bats: 0, rain: 0, splashes: 0 };
  if (reducedMotion) return out;
  for (const kind of Object.keys(TIER_MIN) as ParticleKind[]) out[kind] = Math.max(TIER_MIN[kind], Math.round(HIGH_BUDGET[kind] * share));
  // `rainShare` is the adaptive controller's last step (task 23.20): half the streaks and splash rings.
  out.rain = Math.round(HIGH_BUDGET.rain * RAIN_TIER_SHARE[tier] * rainShare);
  out.splashes = Math.round(HIGH_BUDGET.splashes * SPLASH_TIER_SHARE[tier] * rainShare);
  return out;
}

export const budgetTotal = (b: ParticleBudget): number => b.wisps + b.smoke + b.fireflies + b.crows + b.bats;
/** Rain streaks plus splash rings: bounded by RAIN_CAP. */
export const rainTotal = (b: ParticleBudget): number => b.rain + b.splashes;

/** Which effects a view shows. Wisps, bats, fence crows and fireflies belong to the cursed (night) view. */
export function ambientEffects(ambience: Ambience): Record<ParticleKind | "flag" | "trees" | "water", boolean> {
  const night = ambience === "night";
  return { wisps: night, bats: night, crows: night, fireflies: night, smoke: true, flag: true, trees: true, water: true };
}

// ---- Shared helpers -----------------------------------------------------------------------

function mix(a: number, b: number): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ 0x27d4eb2d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
/** Deterministic number in [0, 1) for a seed and a salt. */
export const hash01 = (seed: number, salt: number): number => mix(seed, salt) / 4294967296;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

export interface Emitter {
  x: number;
  y: number;
  z: number;
  seed: number;
}

/** One particle's schedule: which emitter it belongs to and when its life starts within its period. */
export interface ParticleSlot {
  emitter: number;
  /** Seconds added to the clock, so slots of one emitter never start together. */
  offsetS: number;
  /** Seconds between two births of this slot (life plus a rest). */
  periodS: number;
  /** Drift direction in radians. */
  dir: number;
  /** Per-slot phase for wobble and blink. */
  phase: number;
}

/**
 * Deterministic slots for emitters: at most `perEmitter` each and never more than `budget` in all.
 * When the budget is short, slots spread evenly over the emitter list.
 */
export function particleSlots(emitters: readonly Emitter[], perEmitter: number, budget: number, lifeS: number, restS: readonly [number, number]): ParticleSlot[] {
  const count = Math.max(0, Math.min(Math.floor(budget), emitters.length * Math.max(0, Math.floor(perEmitter))));
  const out: ParticleSlot[] = [];
  for (let k = 0; k < count; k++) {
    const emitter = Math.floor((k * emitters.length) / count);
    const seed = emitters[emitter]!.seed;
    const periodS = lifeS + restS[0] + hash01(seed, k * 3 + 1) * (restS[1] - restS[0]);
    out.push({ emitter, offsetS: hash01(seed, k * 3 + 2) * periodS, periodS, dir: hash01(seed, k * 3 + 3) * Math.PI * 2, phase: hash01(seed, k * 7 + 5) * Math.PI * 2 });
  }
  return out;
}

/** Life progress in [0, 1) of a slot at `tS`, or -1 while it rests between births. */
export function slotLife(slot: ParticleSlot, tS: number, lifeS: number): number {
  const local = (((tS + slot.offsetS) % slot.periodS) + slot.periodS) % slot.periodS;
  return local < lifeS ? local / lifeS : -1;
}

export interface ParticlePose {
  x: number;
  y: number;
  z: number;
  /** 0 hides the particle. */
  alpha: number;
  size: number;
}
export const newParticlePose = (): ParticlePose => ({ x: 0, y: 0, z: 0, alpha: 0, size: 0 });

function hide(out: ParticlePose, e: Emitter): ParticlePose {
  out.x = e.x;
  out.y = e.y;
  out.z = e.z;
  out.alpha = 0;
  out.size = 0;
  return out;
}

// ---- Ghost wisps (cursed) -----------------------------------------------------------------

export const WISP_LIFE_S = 6;
export const WISP_REST_S: readonly [number, number] = [1.5, 7];
export const WISPS_PER_HOUSE = 2;
export const WISP_START_Y = 0.6;
export const WISP_RISE = 1.9;
export const WISP_DRIFT = 0.75;
export const WISP_ALPHA = 0.45;
export const WISP_SIZE = 0.42;

/** Houses of dark or sick districts in the cursed view (none in cozy). */
export function wispEmitters(view: Pick<VillageViewModel, "ambience" | "citizens" | "districts">): Emitter[] {
  if (!ambientEffects(view.ambience).wisps) return [];
  const cursed = new Set(view.districts.filter((d) => d.dark || d.redGlow).map((d) => d.id));
  return view.citizens
    .filter((c) => cursed.has(c.districtId))
    .map((c) => {
      const [x, z] = tileToWorld(c.tile);
      return { x, y: tileHeight(c.tile) + WISP_START_Y, z, seed: c.seed };
    });
}

/** Extra downwind drift of a wisp over its life at full wind strength. */
export const WISP_WIND = 0.25;

/** Wisp at `tS`: rises and drifts out of its house (and a little downwind), fades in quickly and out slowly. */
export function wispState(slot: ParticleSlot, e: Emitter, tS: number, out: ParticlePose = newParticlePose(), wind: Readonly<Wind> = FULL_WIND): ParticlePose {
  const u = slotLife(slot, tS, WISP_LIFE_S);
  if (u < 0) return hide(out, e);
  const r = WISP_DRIFT * u;
  const wobble = Math.sin(u * 7 + slot.phase) * 0.08;
  const w = WISP_WIND * wind.strength * u;
  out.x = e.x + Math.cos(slot.dir) * r + wobble + wind.dirX * w;
  out.z = e.z + Math.sin(slot.dir) * r - wobble + wind.dirZ * w;
  out.y = e.y + WISP_RISE * u;
  out.alpha = WISP_ALPHA * wispFade(u);
  out.size = WISP_SIZE * (0.7 + 0.6 * u);
  return out;
}
/** Wisp opacity over its life: 0 at birth and death, 1 at most. */
export const wispFade = (u: number): number => (u < 0 || u >= 1 ? 0 : smooth(u / 0.2) * (1 - smooth((u - 0.5) / 0.5)));

// ---- Chimney smoke (both views) -----------------------------------------------------------

/** Chimney tops of the kit house models (local x, y, z; measured from kit.glb). Others have no chimney. */
export const CHIMNEY_TOPS: Readonly<Record<number, readonly [number, number, number]>> = {
  6: [0, 0.93, -0.35],
  7: [0, 0.93, -0.35],
  8: [0, 0.93, -0.35],
  9: [0, 0.93, -0.35],
  10: [0.14, 1.28, -0.42],
  11: [0.14, 1.28, -0.42],
  12: [0.14, 1.28, -0.42],
  13: [0.14, 1.28, -0.42],
  15: [0.21, 0.98, -0.14],
  18: [-0.14, 1.4, -0.07],
};
/** Share of chimney houses that smoke: more in the cozy day, fewer at night. */
export const SMOKE_SHARE: Readonly<Record<Ambience, number>> = { day: 0.5, night: 0.25 };
export const SMOKE_LIFE_S = 3.2;
export const SMOKE_REST_S: readonly [number, number] = [0, 0.6];
export const PUFFS_PER_CHIMNEY = 5;
/** Height of a small kit house (models 6 to 9 measure 0.93; 10 to 13 measure 1.28). */
export const HOUSE_HEIGHT = 1;
/** A puff rises about one house height above its chimney, then is gone. */
export const SMOKE_RISE = HOUSE_HEIGHT;
/** Nothing of the smoke is ever drawn higher than this above the chimney top. */
export const SMOKE_CEILING = 1.2 * HOUSE_HEIGHT;
export const SMOKE_WIND = 0.22;
export const SMOKE_ALPHA = 0.45;
/** Puff diameter in world units at birth and at the top of the rise: small puffs, never balls. */
export const SMOKE_SIZE: readonly [number, number] = [0.08, 0.22];

export interface HouseAt {
  model: number;
  tile: Tile;
  seed: number;
}

/** A deterministic subset of houses with a chimney, emitting at the chimney top. */
export function chimneyEmitters(houses: readonly HouseAt[], ambience: Ambience): Emitter[] {
  const share = SMOKE_SHARE[ambience];
  const out: Emitter[] = [];
  for (const h of houses) {
    const top = CHIMNEY_TOPS[h.model];
    if (!top || hash01(h.seed, 0x5e0c) >= share) continue;
    const [x, z] = tileToWorld(h.tile);
    out.push({ x: x + top[0], y: tileHeight(h.tile) + top[1] + 0.02, z: z + top[2], seed: h.seed });
  }
  return out;
}

/** A smoke puff: rises from the chimney, leans downwind with the shared wind, grows and fades. */
export function smokeState(slot: ParticleSlot, e: Emitter, tS: number, out: ParticlePose = newParticlePose(), wind: Readonly<Wind> = FULL_WIND): ParticlePose {
  const u = slotLife(slot, tS, SMOKE_LIFE_S);
  if (u < 0) return hide(out, e);
  const lean = SMOKE_WIND * wind.strength * u * u;
  out.x = e.x + wind.dirX * lean + Math.sin(u * 5 + slot.phase) * 0.03 * u;
  out.z = e.z + wind.dirZ * lean + Math.sin(slot.dir) * 0.05 * u;
  out.y = e.y + SMOKE_RISE * u;
  out.alpha = SMOKE_ALPHA * smokeFade(u);
  out.size = SMOKE_SIZE[0] + (SMOKE_SIZE[1] - SMOKE_SIZE[0]) * u;
  return out;
}
/** Smoke opacity over its life: fades in at the chimney, reaches 0 at the top of the rise (u = 1). */
export const smokeFade = (u: number): number => (u < 0 || u >= 1 ? 0 : smooth(u / 0.1) * (1 - smooth((u - 0.25) / 0.75)));

// ---- Fireflies (freed districts, cursed view) ---------------------------------------------

export const FIREFLIES_PER_ANCHOR = 4;
export const FIREFLY_RANGE = 0.6;
export const FIREFLY_SIZE = 0.12;
export const FIREFLY_BLINK_RATE = 1.7;

/** Anchors near the decor (lanterns) and house corners of Freed Districts, in the cursed view only. */
export function fireflyAnchors(view: Pick<VillageViewModel, "ambience" | "citizens" | "districts">): Emitter[] {
  if (!ambientEffects(view.ambience).fireflies) return [];
  const byPath = new Map(view.citizens.map((c) => [c.path, c]));
  const out: Emitter[] = [];
  for (const d of view.districts) {
    if (d.decor === null) continue;
    const citizens = d.citizenPaths.flatMap((p) => (byPath.has(p) ? [byPath.get(p)!] : []));
    for (const spot of decorSpots(citizens.map((c) => c.tile))) {
      const [x, z] = tileToWorld(spot.tile);
      out.push({ x: x + spot.dx, y: 0.35, z: z + spot.dz, seed: mix(spot.tile.q * 31 + spot.tile.r, 0xf1) });
    }
    for (const c of citizens) {
      const [x, z] = tileToWorld(c.tile);
      out.push({ x: x - 0.7, y: 0.4, z: z - 0.4, seed: c.seed });
    }
  }
  return out;
}

/** Firefly brightness: short warm pulses, in [0, 1]. */
export function fireflyBlink(phase: number, tS: number): number {
  const s = Math.sin(tS * FIREFLY_BLINK_RATE + phase);
  return s <= 0 ? 0 : s ** 6;
}

/** A firefly loops gently around its anchor and blinks. Always alive (no rest). */
export function fireflyState(slot: ParticleSlot, e: Emitter, tS: number, out: ParticlePose = newParticlePose()): ParticlePose {
  const p = slot.phase;
  out.x = e.x + (Math.sin(tS * 0.45 + p) * 0.75 + Math.sin(tS * 1.3 + 2 * p) * 0.25) * FIREFLY_RANGE;
  out.z = e.z + (Math.cos(tS * 0.38 + p * 1.7) * 0.75 + Math.cos(tS * 1.1 + p) * 0.25) * FIREFLY_RANGE;
  out.y = e.y + 0.2 + Math.sin(tS * 0.9 + p) * 0.15;
  out.alpha = fireflyBlink(p, tS);
  out.size = FIREFLY_SIZE;
  return out;
}

// ---- Fence crows (cursed) -----------------------------------------------------------------

/** Kit fence top (0.5 high) at the fence height scale (0.8), on the ground. */
export const FENCE_TOP_Y = 0.012 + 0.5 * 0.8;
/** A citizen this close scares a perched crow away. */
export const CROW_SCARE_RADIUS = 1.4;
/** A crow stays away at least this long, then lands once no citizen is near. */
export const CROW_AWAY_MS = 9000;
export const CROW_TAKEOFF_MS = 1200;
export const CROW_LAND_MS = 1600;
export const CROW_FLIGHT_RADIUS = 1.6;
export const CROW_FLIGHT_HEIGHT = 2.6;

export interface Perch {
  x: number;
  y: number;
  z: number;
  /** Facing along the fence, radians around y. */
  heading: number;
}

/** Perches on the middle of fence pieces, spread evenly over all runs, at most `budget`. */
export function crowPerches(borders: readonly BorderDetail[], budget: number): Perch[] {
  const fences = borders.filter((b) => b.kind === "fence");
  const count = Math.min(fences.length, Math.max(0, Math.floor(budget)));
  const out: Perch[] = [];
  for (let k = 0; k < count; k++) {
    const b = fences[Math.floor(((k + 0.5) * fences.length) / count)]!;
    const [a, c] = edgeSegment(b.tile, b.edge);
    out.push({ x: (a[0] + c[0]) / 2, y: FENCE_TOP_Y * b.scale, z: (a[1] + c[1]) / 2, heading: Math.atan2(c[0] - a[0], c[1] - a[1]) });
  }
  return out;
}

export type CrowMode = "perched" | "away";
export interface CrowState {
  mode: CrowMode;
  sinceMs: number;
  /** How long this flight lasts at least (a crow startled by a strike comes back sooner than CROW_AWAY_MS). */
  awayMs?: number;
}
export const INITIAL_CROW: Readonly<CrowState> = { mode: "perched", sinceMs: -Infinity };

/**
 * Next crow state. A perched crow flies off when the nearest citizen is within CROW_SCARE_RADIUS;
 * an away crow comes back after CROW_AWAY_MS once nobody is near its perch. Returns `prev` when
 * nothing changes, so callers can update in place without allocating.
 */
export function crowState(prev: Readonly<CrowState>, nearestCitizenDist: number, nowMs: number): Readonly<CrowState> {
  const near = nearestCitizenDist < CROW_SCARE_RADIUS;
  if (prev.mode === "perched" && near) return { mode: "away", sinceMs: nowMs };
  if (prev.mode === "away" && !near && nowMs - prev.sinceMs >= (prev.awayMs ?? CROW_AWAY_MS)) return { mode: "perched", sinceMs: nowMs };
  return prev;
}
/** A crow startled by a lightning strike flies off at once and lands again after this long (task 23.27). */
export const CROW_STRIKE_AWAY_MS = 4500;
/**
 * The crow state after a nearby strike at `nowMs`: a perched crow takes off (and comes back after CROW_STRIKE_AWAY_MS); one
 * already away stays away as it was; one still settling back down takes off again. Reduced motion: the crow stays put.
 */
export function crowScare(prev: Readonly<CrowState>, nowMs: number, reduced = false): Readonly<CrowState> {
  if (reduced || prev.mode === "away") return prev;
  return { mode: "away", sinceMs: nowMs, awayMs: CROW_STRIKE_AWAY_MS };
}
/** Crows in flight keep at least this far from the camera (world units). */
export const CROW_FLIGHT_CAMERA_MIN = 5;
/** Pushes the crow `pose` straight away from the camera (cx, cy, cz) until it is at least `min` from it. Only while in flight. In place. */
export function keepCrowFromCamera(pose: CrowPose, cx: number, cy: number, cz: number, min: number = CROW_FLIGHT_CAMERA_MIN): CrowPose {
  if (pose.flight <= 0.01) return pose;
  const dx = pose.x - cx;
  const dy = pose.y - cy;
  const dz = pose.z - cz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d >= min) return pose;
  if (d < 1e-6) {
    pose.y = cy + min;
    return pose;
  }
  const k = min / d;
  pose.x = cx + dx * k;
  pose.y = cy + dy * k;
  pose.z = cz + dz * k;
  return pose;
}

export interface CrowPose {
  x: number;
  y: number;
  z: number;
  /** 0 = sitting still on the perch, 1 = fully in flight. */
  flight: number;
  heading: number;
}
export const newCrowPose = (): CrowPose => ({ x: 0, y: 0, z: 0, flight: 0, heading: 0 });

/** Crow position: on the perch, taking off into a loop above it, or gliding back down to land. */
export function crowPose(perch: Perch, state: Readonly<CrowState>, nowMs: number, index: number, out: CrowPose = newCrowPose()): CrowPose {
  const since = nowMs - state.sinceMs;
  const flight = state.mode === "away" ? smooth(since / CROW_TAKEOFF_MS) : 1 - smooth(since / CROW_LAND_MS);
  const a = nowMs / 1000 * 1.1 + index * 1.7;
  const r = CROW_FLIGHT_RADIUS * (0.8 + 0.2 * Math.sin(a * 0.7));
  out.x = perch.x + Math.cos(a) * r * flight;
  out.z = perch.z + Math.sin(a) * r * flight;
  out.y = perch.y + CROW_FLIGHT_HEIGHT * flight;
  out.flight = flight;
  out.heading = flight > 0.01 ? -a : perch.heading;
  return out;
}

// ---- Castle flag --------------------------------------------------------------------------

/** Flag pole top on the castle (model 22, measured) and the cloth size. */
export const FLAG_POLE_TOP: readonly [number, number, number] = [0, 3.98, 0];
export const FLAG_LENGTH = 0.42;
export const FLAG_HEIGHT = 0.24;
export const FLAG_AMPLITUDE = 0.05;
export const FLAG_WAVES = 1.25;
export const FLAG_SPEED = 4.2;

/**
 * Sideways cloth offset at `u` along the flag (0 at the pole, 1 at the free end). Zero at the pole.
 * `strength` is the shared wind strength (mirrored in the flag shader as uFlagWind).
 */
export function flagWave(u: number, tS: number, strength = 1): number {
  const k = clamp01(u);
  return FLAG_AMPLITUDE * strength * k * Math.sin(k * FLAG_WAVES * Math.PI * 2 - tS * FLAG_SPEED);
}

/** Yaw (radians about y) that turns the flag cloth, modelled along -z, to point downwind. */
export const flagYaw = (wind: Readonly<Wind>): number => Math.atan2(-wind.dirX, -wind.dirZ);

// ---- Tree sway ----------------------------------------------------------------------------

/** Largest sideways sway at the crown, as a share of the tree height. */
export const TREE_SWAY = 0.035;
export const TREE_SWAY_SPEED = 1.1;

/** Per-instance phase from the tree's world position (mirrored in the tree shader). */
export const treePhase = (x: number, z: number): number => x * 0.37 + z * 0.61;

/**
 * Sideways sway at local height `y` of a tree `height` high. Zero at and below the base. The sway
 * runs along (1, 0.6), the shared wind direction; `strength` is the shared wind strength (uTreeWind).
 */
export function treeSway(y: number, height: number, phase: number, tS: number, strength = 1): number {
  const h = clamp01(y / Math.max(height, 1e-6));
  return TREE_SWAY * strength * height * h * h * Math.sin(tS * TREE_SWAY_SPEED + phase);
}

// ---- Water ripples ------------------------------------------------------------------------

/** Small moving ripples on top of the shimmer (mirrored in the water shader). */
export const WATER_RIPPLE_AMPLITUDE = 0.045;
export function waterRipple(x: number, z: number, tS: number): number {
  const a = Math.sin(x * 3.1 + z * 2.3 - tS * 1.7);
  const b = Math.sin(x * -2.2 + z * 3.7 + tS * 1.3);
  return WATER_RIPPLE_AMPLITUDE * a * b;
}
