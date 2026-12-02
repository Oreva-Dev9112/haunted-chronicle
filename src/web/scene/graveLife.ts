// Pale ghosts that now and then rise from a grave (task 23.27). Pure and deterministic: no three, React or clock (the time is
// passed in). The ghosts are slots of the shared ghost pool (ghostPool.ts, drawn by GhostLayer as one mesh).
//
// The schedule: time is cut into slots of RISE_SLOT_MS. In every slot each of RISE_MAX "lanes" may release one ghost, from the
// grave whose own seed ranks first for that slot and lane, starting within the first 900 ms of the slot and lasting RISE_MS
// (shorter than a slot). So at most RISE_MAX ghosts rise at once, whatever the number of graves, and the same graves rise at the
// same times on every run. Reduced motion: none (a rising ghost is a passing flourish). Graves are headstones and secret graves.
import { acquireGhost, ghosts, releaseGhost, setGhost, type GhostPool } from "./ghostPool";
import { hash01 } from "./lifeMath";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

export const RISE_SLOT_MS = 6000;
export const RISE_MS = 5000;
/** At most this many ghosts rise at the same time. */
export const RISE_MAX = 3;
/** Chance per slot that lane 0, 1, 2 releases a ghost: about one rise every 6-10 s in all. */
export const RISE_LANE_CHANCE: readonly number[] = [0.55, 0.3, 0.12];
/** Height (world units, at stone scale 1) a ghost climbs, how far it drifts sideways, its size and its most visible opacity. */
export const RISE_HEIGHT = 1.1;
export const RISE_DRIFT = 0.6;
export const RISE_SIZE = 0.6;
export const RISE_ALPHA = 0.4;

export interface RisePlan {
  /** Index of the grave, or -1 when this lane is quiet in this slot. */
  grave: number;
  startMs: number;
  /** Direction the ghost drifts (radians). */
  heading: number;
}
export const newRisePlan = (): RisePlan => ({ grave: -1, startMs: 0, heading: 0 });

/** The ghost of `lane` in slot `slot` for graves with these seeds. Writes into `out`. */
export function risePlan(slot: number, lane: number, seeds: ArrayLike<number>, out: RisePlan): RisePlan {
  out.grave = -1;
  if (seeds.length === 0 || !(hash01(slot, 17 + lane) < (RISE_LANE_CHANCE[lane] ?? 0))) return out;
  let best = Infinity;
  for (let g = 0; g < seeds.length; g++) {
    const h = hash01(seeds[g]! | 0, slot * RISE_MAX + lane + 31);
    if (h < best) {
      best = h;
      out.grave = g;
    }
  }
  out.startMs = slot * RISE_SLOT_MS + hash01(slot, 23 + lane) * (RISE_SLOT_MS - RISE_MS - 100);
  out.heading = hash01(slot, 29 + lane) * Math.PI * 2;
  return out;
}

export interface RiseLook {
  /** 0..1 how far through its rise. -1: not rising. */
  progress: number;
  alpha: number;
  /** Height above the stone's foot and sideways drift, at stone scale 1. */
  rise: number;
  dx: number;
  dz: number;
}
export const newRiseLook = (): RiseLook => ({ progress: -1, alpha: 0, rise: 0, dx: 0, dz: 0 });

/** Where a planned ghost is `tMs` after the scene started. Writes into `out`; `progress` is -1 outside its rise. */
export function riseLook(plan: RisePlan, tMs: number, reduced: boolean, out: RiseLook): RiseLook {
  out.progress = -1;
  out.alpha = 0;
  out.rise = 0;
  out.dx = 0;
  out.dz = 0;
  if (reduced || plan.grave < 0) return out;
  const age = tMs - plan.startMs;
  if (!(age >= 0) || age >= RISE_MS) return out;
  const p = age / RISE_MS;
  out.progress = p;
  out.alpha = RISE_ALPHA * Math.min(smooth(p / 0.25), smooth((1 - p) / 0.55));
  out.rise = RISE_HEIGHT * (1 - (1 - p) ** 2);
  out.dx = Math.cos(plan.heading) * RISE_DRIFT * p;
  out.dz = Math.sin(plan.heading) * RISE_DRIFT * p;
  return out;
}

/** Where a ghost can rise from: a headstone or a secret grave. */
export interface RiseSpot {
  x: number;
  y: number;
  z: number;
}

export interface RiseRig {
  plans: RisePlan[];
  /** The slot index each lane's plan was made for (-1: none yet). */
  slotOf: Float64Array;
  /** Ghost pool slot of each lane (-1: none). */
  ghost: Int16Array;
  look: RiseLook;
}
export const newRiseRig = (): RiseRig => ({
  plans: Array.from({ length: RISE_MAX }, newRisePlan),
  slotOf: new Float64Array(RISE_MAX).fill(-1),
  ghost: new Int16Array(RISE_MAX).fill(-1),
  look: newRiseLook(),
});

/** Gives every ghost slot back and forgets the plans (the set of graves changed, or the scene is going away). */
export function resetRisers(rig: RiseRig, pool: GhostPool = ghosts): void {
  for (let lane = 0; lane < RISE_MAX; lane++) {
    if (rig.ghost[lane]! >= 0) releaseGhost(rig.ghost[lane]!, pool);
    rig.ghost[lane] = -1;
    rig.slotOf[lane] = -1;
  }
}

/**
 * One frame of the rising ghosts at `nowMs`: plans each lane for the slot it is in, and moves its pool ghost (acquired when it
 * starts, given back when it ends). `size` scales the ghost and its climb (the stones grow with the village). When the pool is
 * full that ghost is skipped. Allocation-free.
 */
export function stepRisers(rig: RiseRig, nowMs: number, seeds: ArrayLike<number>, spots: readonly RiseSpot[], reduced: boolean, size: number, pool: GhostPool = ghosts): void {
  const slot = Math.floor(nowMs / RISE_SLOT_MS);
  for (let lane = 0; lane < RISE_MAX; lane++) {
    if (rig.slotOf[lane] !== slot) {
      rig.slotOf[lane] = slot;
      risePlan(slot, lane, seeds, rig.plans[lane]!);
    }
    const plan = rig.plans[lane]!;
    const spot = plan.grave >= 0 ? spots[plan.grave] : undefined;
    riseLook(plan, nowMs, reduced || spot === undefined, rig.look);
    if (rig.look.progress < 0 || spot === undefined) {
      if (rig.ghost[lane]! >= 0) {
        releaseGhost(rig.ghost[lane]!, pool);
        rig.ghost[lane] = -1;
      }
      continue;
    }
    if (rig.ghost[lane]! < 0) rig.ghost[lane] = acquireGhost(pool);
    const g = rig.ghost[lane]!;
    if (g >= 0) setGhost(g, spot.x + rig.look.dx * size, spot.y + 0.05 + rig.look.rise * size, spot.z + rig.look.dz * size, RISE_SIZE * size, rig.look.alpha, 0, pool);
  }
}
