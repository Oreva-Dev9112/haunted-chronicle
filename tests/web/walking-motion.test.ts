import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView, type VillageViewModel } from "@core/view";
import { CASTLE_MODEL } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import { tileWorld } from "@core/scenery";
import type { Snapshot } from "@core/types";
import {
  EASE_SECONDS,
  INITIAL_MOTION,
  MAX_CROWD_SPEED,
  MAX_TURN_RATE,
  SQUASH,
  STRETCH,
  SWAY_ROLL,
  WALKER_RADIUS,
  WALK_BOB,
  WALK_SPEED_MAX,
  angleDelta,
  citizenPose,
  createCrowd,
  crowdDistance,
  districtGathering,
  easedDuration,
  easedRate,
  easedTime,
  footprintOf,
  gaitShape,
  houseModels,
  newPose,
  nextMotionState,
  stepCrowd,
  turnToward,
  wallGrid,
  walkNetwork,
  type CitizenRoute,
  type MotionState,
} from "../../src/web/scene/walking";

function village(files: number, folders: number): VillageViewModel {
  const snapshot: Snapshot = {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % folders}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  return cozyView(deriveWorldState(snapshot, null, { nowMs: 0 }).world);
}

const FRAME_MS = 1000 / 30;

describe("eased starts and stops", () => {
  it("cover the whole walk, with a rate that rises from 0, holds at 1 and falls back to 0 without jumps", () => {
    for (const T of [0.05, 0.2, EASE_SECONDS, 1, 4.5]) {
      const D = easedDuration(T);
      expect(D).toBeCloseTo(T + EASE_SECONDS, 12);
      expect(easedTime(T, 0)).toBe(0);
      expect(easedTime(T, D)).toBeCloseTo(T, 12);
      expect(easedRate(T, 0)).toBe(0);
      expect(easedRate(T, D)).toBe(0);
      const dt = 0.001;
      let prevRate = 0;
      let prevTime = 0;
      for (let e = dt; e <= D; e += dt) {
        const r = easedRate(T, e);
        expect(r).toBeLessThanOrEqual(1 + 1e-12);
        // Continuous rate, bounded acceleration (smoothstep peak slope 1.5 over the ramp).
        expect(Math.abs(r - prevRate)).toBeLessThanOrEqual((1.5 / Math.min(EASE_SECONDS, D / 2)) * dt + 1e-9);
        const tau = easedTime(T, e);
        expect(tau).toBeGreaterThanOrEqual(prevTime - 1e-12);
        expect(tau - prevTime).toBeCloseTo(((r + prevRate) / 2) * dt, 5);
        prevRate = r;
        prevTime = tau;
      }
      if (T >= EASE_SECONDS) expect(easedRate(T, D / 2)).toBeCloseTo(1, 12);
    }
    expect(easedDuration(0)).toBe(0);
  });

  it("a walking citizen's speed never jumps between frames (no instant start or stop)", () => {
    const view = village(24, 3);
    const net = walkNetwork(view);
    // Smoothstep ramps: at most 1.5 * top speed / EASE_SECONDS of acceleration, plus some for corners
    // (a frame's chord across a lane corner is a little shorter). An instant start would be the full speed (0.28+).
    const bound = ((1.5 * WALK_SPEED_MAX) / EASE_SECONDS) * (FRAME_MS / 1000) * 1.6;
    expect(bound).toBeLessThan(0.5 * 0.28);
    // Speed at t from a 1 ms step; samples whose two 1 ms steps bend (a polyline corner) are skipped.
    const speedAt = (route: CitizenRoute, t: number): number | null => {
      const a = citizenPose(route, INITIAL_MOTION, t - 1, false, newPose());
      const b = citizenPose(route, INITIAL_MOTION, t, false, newPose());
      const c = citizenPose(route, INITIAL_MOTION, t + 1, false, newPose());
      const d1 = Math.hypot(b.x - a.x, b.z - a.z);
      const d2 = Math.hypot(c.x - b.x, c.z - b.z);
      if (d1 > 1e-7 && d2 > 1e-7 && ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / (d1 * d2) < 0.999) return null;
      return d2 / 0.001;
    };
    for (const c of view.citizens) {
      const route = net.routes.get(c.path)!;
      let prevV: number | null = null;
      let moving = 0;
      for (let t = FRAME_MS; t < 40000; t += FRAME_MS) {
        const v = speedAt(route, t);
        if (v !== null && prevV !== null) expect(Math.abs(v - prevV)).toBeLessThanOrEqual(bound);
        if (v !== null && v > 0.05) moving++;
        prevV = v;
      }
      expect(moving).toBeGreaterThan(0);
    }
  });
});

describe("turning", () => {
  it("never turns faster than the bound and always takes the short way round", () => {
    const angles = Array.from({ length: 41 }, (_, i) => -10 + i * 0.5);
    for (const a of angles)
      for (const b of angles)
        for (const dt of [0, 0.01, 1 / 30, 0.1, 0.5]) {
          const h = turnToward(a, b, dt);
          const moved = angleDelta(a, h);
          const want = angleDelta(a, b);
          expect(Math.abs(moved)).toBeLessThanOrEqual(MAX_TURN_RATE * dt + 1e-9);
          if (Math.abs(want) <= MAX_TURN_RATE * dt) expect(Math.abs(angleDelta(h, b))).toBeLessThan(1e-9);
          else if (dt > 0 && Math.abs(want) < Math.PI - 1e-6) expect(Math.sign(moved)).toBe(Math.sign(want));
          expect(h).toBeGreaterThan(-Math.PI - 1e-12);
          expect(h).toBeLessThanOrEqual(Math.PI + 1e-12);
        }
    // Across the wrap: from just below pi to just above -pi is a small step, not a full circle.
    expect(Math.abs(angleDelta(3.1, turnToward(3.1, -3.1, 1)))).toBeCloseTo(2 * Math.PI - 6.2, 9);
  });
});

describe("bounce, sway, squash and stretch", () => {
  it("stay small and bounded, keep the volume, squash on landing and stretch in the air", () => {
    const bad: string[] = [];
    for (let s = 0; s < 40; s += 0.01)
      for (const g of [0, 0.3, 1, 1.5])
        for (const limp of [false, true]) {
          const sh = gaitShape(s, g, limp, false);
          const ok =
            sh.bob >= 0 &&
            sh.bob <= WALK_BOB + 1e-12 &&
            Math.abs(sh.sway) <= SWAY_ROLL + 1e-12 &&
            sh.scaleY >= 1 - SQUASH - 1e-12 &&
            sh.scaleY <= 1 + STRETCH + 1e-12 &&
            Math.abs(sh.scaleY * sh.scaleXZ * sh.scaleXZ - 1) < 1e-9 &&
            (g !== 0 || (sh.bob === 0 && sh.sway === 0 && sh.scaleY === 1 && sh.scaleXZ === 1));
          if (!ok) bad.push(`${s} ${g} ${limp}: ${JSON.stringify(sh)}`);
        }
    expect(bad).toEqual([]);
    const landing = gaitShape(2 * Math.PI, 1, false, false);
    expect(landing.bob).toBeCloseTo(0, 9);
    expect(landing.scaleY).toBeCloseTo(1 - SQUASH, 9);
    const air = gaitShape(Math.PI / 2, 1, false, false);
    expect(air.bob).toBeCloseTo(WALK_BOB, 9);
    expect(air.scaleY).toBeCloseTo(1 + STRETCH, 9);
  });

  it("are all zero under reduced motion, and a reduced-motion pose has no gait", () => {
    for (let s = 0; s < 10; s += 0.5) expect(gaitShape(s, 1, false, true)).toEqual({ bob: 0, sway: 0, scaleY: 1, scaleXZ: 1 });
    const view = village(24, 3);
    const route = walkNetwork(view).routes.get(view.citizens[0]!.path)!;
    for (let t = 0; t < 20000; t += 500) {
      const p = citizenPose(route, INITIAL_MOTION, t, true);
      expect(p.gait).toBe(0);
      expect(p.bob).toBe(0);
    }
  });

  it("a walking citizen's step phase advances with the distance it walks (faster walkers step faster)", () => {
    const view = village(24, 3);
    const route = walkNetwork(view).routes.get(view.citizens[1]!.path)!;
    let walked = false;
    for (let t = 0; t < 30000; t += 50) {
      const p = citizenPose(route, INITIAL_MOTION, t, false);
      if (p.gait > 0.5) walked = true;
      expect(p.gait).toBeGreaterThanOrEqual(0);
      expect(p.gait).toBeLessThanOrEqual(1 + 1e-12);
    }
    expect(walked).toBe(true);
  });
});

interface SimCase {
  name: string;
  view: VillageViewModel;
  gatherAtMs?: number;
}

function simulate({ view, gatherAtMs }: SimCase) {
  const net = walkNetwork(view);
  const entries: { route: CitizenRoute; state: MotionState }[] = view.citizens.map((c) => ({ route: net.routes.get(c.path)!, state: INITIAL_MOTION }));
  const crowd = createCrowd(view.citizens.map((c) => c.seed), 0);
  const walls = wallGrid(net.obstacles);
  const radius = WALKER_RADIUS;
  const minGap = crowdDistance(radius);
  // The real walls: each house's footprint (table, at least the measured model) plus a body.
  const models = houseModels(view.citizens);
  const houses = [
    { x: tileWorld(CASTLE_TILE)[0], z: tileWorld(CASTLE_TILE)[1], r: footprintOf(CASTLE_MODEL) + radius },
    ...view.citizens.map((c) => ({ x: tileWorld(c.tile)[0], z: tileWorld(c.tile)[1], r: footprintOf(models.get(c.path)!) + radius })),
  ];
  const near = entries.map((e) => houses.filter((h) => Math.hypot(h.x - e.route.centre[0], h.z - e.route.centre[1]) < 5));
  const poseAt = (i: number, tMs: number, out: ReturnType<typeof newPose>) => {
    citizenPose(entries[i]!.route, entries[i]!.state, tMs, false, out);
  };
  const n = view.citizens.length;
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  const ph = new Float64Array(n);
  const wasVisible = new Uint8Array(n);
  const travelled = new Float64Array(n);
  let closest = Infinity;
  let worstStep = 0;
  let worstTurn = 0;
  let wallHits = 0;
  let sideSteps = 0;
  let waits = 0;
  let gathered = false;
  const frames = Math.round(120000 / FRAME_MS);
  // Pair check on a grid with cells of minGap: any pair closer than minGap sits in the same or a
  // neighbouring cell, so `closest` is exact whenever it is below minGap (what the test asserts).
  const cell = minGap;
  const grid = new Map<number, number[]>();
  const key = (gx: number, gz: number) => (gx + 4096) * 8192 + (gz + 4096);
  for (let f = 0; f <= frames; f++) {
    const t = f * FRAME_MS;
    if (gatherAtMs !== undefined && !gathered && t >= gatherAtMs) {
      gathered = true;
      const id = view.districts[0]!.id;
      for (const [path, plan] of districtGathering(net, view, id)) {
        const i = view.citizens.findIndex((c) => c.path === path);
        entries[i]!.state = nextMotionState(entries[i]!.route, entries[i]!.state, "stroll", crowd.clock[i]!, plan);
      }
    }
    stepCrowd(crowd, f === 0 ? 0 : FRAME_MS, radius, walls, poseAt);
    grid.clear();
    for (let i = 0; i < n; i++) {
      if (!crowd.visible[i]) continue;
      const gx = Math.floor(crowd.x[i]! / cell);
      const gz = Math.floor(crowd.z[i]! / cell);
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(key(gx + dx, gz + dz)) ?? []) closest = Math.min(closest, Math.hypot(crowd.x[i]! - crowd.x[j]!, crowd.z[i]! - crowd.z[j]!));
      const k = key(gx, gz);
      const bucket = grid.get(k);
      if (bucket) bucket.push(i);
      else grid.set(k, [i]);
    }
    for (let i = 0; i < n; i++) {
      if (!crowd.visible[i]) {
        wasVisible[i] = 0;
        continue;
      }
      const x = crowd.x[i]!;
      const z = crowd.z[i]!;
      for (const h of near[i]!) if (Math.hypot(x - h.x, z - h.z) < h.r) wallHits++;
      if (wasVisible[i]) {
        const step = Math.hypot(x - px[i]!, z - pz[i]!);
        worstStep = Math.max(worstStep, step);
        travelled[i] = travelled[i]! + step;
        worstTurn = Math.max(worstTurn, Math.abs(angleDelta(ph[i]!, crowd.heading[i]!)));
      }
      if (crowd.offset[i] !== 0) sideSteps++;
      if (crowd.rate[i] === 0) waits++;
      px[i] = x;
      pz[i] = z;
      ph[i] = crowd.heading[i]!;
      wasVisible[i] = 1;
    }
  }
  return { closest, minGap, worstStep, worstTurn, wallHits, travelled, sideSteps, waits, crowd };
}

describe("crowding", () => {
  const cases: SimCase[] = [
    { name: "24 files, one district gathering by its lantern", view: village(24, 3), gatherAtMs: 10000 },
    { name: "180 files", view: village(180, 9), gatherAtMs: 30000 },
  ];
  for (const sim of cases) {
    it(`two citizens never pass through each other or enter a house, and nobody teleports or spins (${sim.name}, 120 s at 30 fps)`, () => {
      const r = simulate(sim);
      expect(r.closest).toBeGreaterThanOrEqual(r.minGap - 1e-9);
      expect(r.minGap).toBeGreaterThanOrEqual(2 * WALKER_RADIUS);
      expect(r.wallHits).toBe(0);
      expect(r.worstStep).toBeLessThanOrEqual((MAX_CROWD_SPEED * FRAME_MS) / 1000 + 1e-9);
      expect(r.worstTurn).toBeLessThanOrEqual((MAX_TURN_RATE * FRAME_MS) / 1000 + 1e-9);
      // They meet: some step aside or wait. Nobody stays stuck: almost everyone keeps walking.
      expect(r.sideSteps + r.waits).toBeGreaterThan(0);
      const walkers = Array.from(r.travelled).filter((d) => d > 3).length;
      expect(walkers).toBeGreaterThan(sim.view.citizens.length * 0.6);
      expect(Array.from(r.crowd.visible).filter((v) => v === 1).length).toBeGreaterThan(sim.view.citizens.length * 0.8);
    }, 240000);
  }

  it("is deterministic", () => {
    const a = simulate({ name: "a", view: village(24, 3), gatherAtMs: 5000 });
    const b = simulate({ name: "b", view: village(24, 3), gatherAtMs: 5000 });
    expect(Array.from(a.crowd.x)).toEqual(Array.from(b.crowd.x));
    expect(Array.from(a.crowd.clock)).toEqual(Array.from(b.crowd.clock));
  }, 120000);
});
