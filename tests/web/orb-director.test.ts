// Task 23.24: the Chronicler orb watches the village. Pure director tests: the roam path, the camera keep-out that follows the
// orb, the stare schedule, the zap that the lightning waits for, heals, Tombstones, the MCP spotlight, the finish, priorities,
// reduced motion and the Low tier. Times are the R3F clock's ms.
// **Validates: Requirements 7.10, 10.12, 15.5, 16.13, 18.1**
import { beforeEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cursedView, type VillageViewModel } from "@core/view";
import type { Snapshot } from "@core/types";
import { guardCamera, islandRadiusOf, orbKeepOutAt, orbKeepOutRadius, cameraObstacles, REFERENCE_FOV } from "../../src/web/scene/camera";
import { heightOf, houseModels } from "../../src/web/scene/walking";
import { ORB_BOB, ORB_RADIUS } from "../../src/web/scene/sceneMath";
import { CASTLE_MODEL } from "@core/kit";
import {
  ACT_FOCUS,
  ACT_HEAL,
  ACT_PERCH,
  ACT_ROAM,
  ACT_STARE,
  ACT_TOMB,
  ACT_ZAP,
  BEAM_FOCUS,
  BEAM_HEAL,
  BEAM_NONE,
  BEAM_STARE,
  BEAM_TOMB,
  BEAM_ZAP,
  CAMERA_MARGIN,
  FOCUS_HOLD_MS,
  HEAL_MS,
  ROAM_SPEED,
  ROAM_SPEED_REDUCED,
  STARE_GAP_MAX_MS,
  STARE_GAP_MIN_MS,
  STARE_MAX_MS,
  STARE_MIN_MS,
  TOMB_MS,
  ZAP_FLY_MAX_MS,
  ZAP_MS,
  altitudeAt,
  buildOrbCtx,
  newOrbOut,
  newOrbState,
  orbStep,
  pushFromCamera,
  roamAt,
  type OrbCtx,
  type OrbOut,
  type OrbState,
} from "../../src/web/scene/orbDirector";
import { newQueue, orbCommands, pushFocus, queuePush, resetOrbCommands } from "../../src/web/state/orbCommands";
import { allocatedBytes } from "./alloc-meter";
import { ORB_PERCH, getOrbWatch, resetOrbWatch } from "../../src/web/state/orbWatch";
import { StormDirector, FLASH_CAP, FLASH_WINDOW_MS, type Strike } from "../../src/web/scene/strikes";
import { landDueSick } from "../../src/web/scene/stormSick";
import { STORM_SEED } from "../../src/web/scene/weather";
import { tileToWorld } from "../../src/web/scene/tiles";

function village(n: number): Snapshot {
  return {
    projectName: "p",
    files: Array.from({ length: n }, (_, i) => ({ path: `src/d${i % 5}/f${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
}
const world = applyPromptSignal(deriveWorldState(village(60), null, { nowMs: 0 }).world, { nowMs: 1 }).world;
const view: VillageViewModel = cursedView(world, "p");
const radius = islandRadiusOf(view);
/** A world with two Tombstones (a deleted file leaves one). */
const tombView: VillageViewModel = { ...view, tombstones: [{ path: "src/gone.ts", tile: view.citizens[3]!.tile, diedAtEventSeq: 1, atMs: 0 }] };

function makeCtx(opts: { reduced?: boolean; beams?: boolean; finished?: boolean; v?: VillageViewModel } = {}): OrbCtx {
  const v = opts.v ?? tombView;
  const ctx = buildOrbCtx({ citizens: v.citizens, tombstones: v.tombstones, radius }, 0x0b1d5e, opts.reduced ?? false, opts.beams ?? true, opts.finished ?? false);
  // The citizens stand at their houses, outdoors (the Villagers would write these every frame).
  for (let i = 0; i < ctx.n; i++) {
    (ctx.villX as Float32Array)[i] = ctx.houseX[i]! + 0.4;
    (ctx.villZ as Float32Array)[i] = ctx.houseZ[i]! + 0.4;
    (ctx.villVisible as Uint8Array)[i] = 1;
  }
  return ctx;
}
interface Sim {
  s: OrbState;
  out: OrbOut;
  ctx: OrbCtx;
  now: number;
}
const sim = (ctx: OrbCtx): Sim => ({ s: newOrbState(), out: newOrbOut(), ctx, now: 1000 });
const FRAME = 16;
function run(sm: Sim, ms: number, each?: (sm: Sim) => void): void {
  const end = sm.now + ms;
  while (sm.now < end) {
    sm.now += FRAME;
    orbStep(sm.s, orbCommands, sm.now, sm.ctx, sm.out);
    each?.(sm);
  }
}
/** Runs until `done` or `maxMs` pass; returns the elapsed ms or -1. */
function until(sm: Sim, maxMs: number, done: (sm: Sim) => boolean): number {
  const start = sm.now;
  while (sm.now - start < maxMs) {
    run(sm, FRAME);
    if (done(sm)) return sm.now - start;
  }
  return -1;
}
beforeEach(() => {
  resetOrbCommands(orbCommands);
  resetOrbWatch();
});

describe("roam path", () => {
  it("stays inside the land, at about twice the tallest house, above every roof and below the cursed clouds", () => {
    const ctx = makeCtx();
    const models = houseModels(tombView.citizens);
    const tallest = Math.max(...[...models.values()].map(heightOf));
    expect(ctx.roamY).toBeCloseTo(2 * tallest, 9);
    // The body clears every roof, the castle top included, and stays under the lowest dark cloud (centre 3.98 + 1.6 + 0.95, half height 0.95).
    expect(ctx.roamY - ORB_RADIUS - ORB_BOB).toBeGreaterThan(tallest);
    expect(ctx.castleY - ORB_RADIUS - ORB_BOB).toBeGreaterThan(heightOf(CASTLE_MODEL));
    expect(ctx.castleY + ORB_RADIUS + ORB_BOB).toBeLessThanOrEqual(3.98 + 1.6 + 0.95 - 0.95 + 1e-9);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 3_600_000, noNaN: true }), fc.boolean(), (t, reduced) => {
        const p = { x: 0, z: 0 };
        roamAt(ctx.roam, t, reduced ? ROAM_SPEED_REDUCED : ROAM_SPEED, p);
        expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(ctx.landRadius - 1 + 1e-6);
        const y = altitudeAt(ctx, p.x, p.z);
        expect(y).toBeGreaterThanOrEqual(ctx.roamY - 1e-9);
        expect(y).toBeLessThanOrEqual(ctx.castleY + 1e-9);
      }),
      { numRuns: 200 },
    );
  });
  it("moves at a constant slow speed and turns smoothly", () => {
    const ctx = makeCtx();
    let prev = { x: 0, z: 0 };
    let prevDir = 0;
    roamAt(ctx.roam, 0, ROAM_SPEED, prev);
    let maxTurn = 0;
    for (let t = 100; t < 400_000; t += 100) {
      const p = { x: 0, z: 0 };
      roamAt(ctx.roam, t, ROAM_SPEED, p);
      const d = Math.hypot(p.x - prev.x, p.z - prev.z) / 0.1;
      expect(d).toBeGreaterThan(0.6);
      expect(d).toBeLessThan(1.0);
      const dir = Math.atan2(p.z - prev.z, p.x - prev.x);
      if (t > 100) maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(dir - prevDir), Math.cos(dir - prevDir))));
      prevDir = dir;
      prev = p;
    }
    // At most a fraction of a radian per 100 ms: no corners.
    expect(maxTurn).toBeLessThan(0.35);
  });
  it("is deterministic from the seed and the clock", () => {
    const a = makeCtx();
    const b = makeCtx();
    const pa = { x: 0, z: 0 };
    const pb = { x: 0, z: 0 };
    for (const t of [0, 1234, 98_765, 5_000_000]) {
      roamAt(a.roam, t, ROAM_SPEED, pa);
      roamAt(b.roam, t, ROAM_SPEED, pb);
      expect(pa).toEqual(pb);
    }
  });
  it("the orb itself, roaming, keeps to those bounds for minutes", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 6000);
    let roamFrames = 0;
    run(sm, 120_000, (m) => {
      if (m.out.act !== ACT_ROAM) return;
      roamFrames++;
      expect(Math.hypot(m.out.x, m.out.z)).toBeLessThanOrEqual(ctx.landRadius - 1 + 1e-6);
      expect(m.out.y).toBeGreaterThanOrEqual(ctx.roamY - 1e-6);
      expect(m.out.y).toBeLessThanOrEqual(ctx.castleY + 1e-6);
    });
    expect(roamFrames).toBeGreaterThan(1000);
  });
});

describe("camera keep-out follows the orb", () => {
  const obstacles = cameraObstacles(view.citizens);
  const R = orbKeepOutRadius(REFERENCE_FOV);
  it("pushFromCamera leaves the orb outside the sphere for any camera, inside the land, without moving the camera", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.double({ min: 0.8, max: 70, noNaN: true }),
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.double({ min: -12, max: 12, noNaN: true }),
        fc.double({ min: 2, max: 8, noNaN: true }),
        fc.double({ min: -12, max: 12, noNaN: true }),
        (cx, cy, cz, ox, oy, oz) => {
          const o = { x: ox, y: oy, z: oz };
          pushFromCamera(o, cx, cy, cz, R + CAMERA_MARGIN, 12);
          expect(Math.hypot(o.x - cx, o.y - cy, o.z - cz)).toBeGreaterThanOrEqual(R + CAMERA_MARGIN - 1e-6);
          // Horizontally inside the land, unless it was already outside it.
          expect(Math.hypot(o.x, o.z)).toBeLessThanOrEqual(Math.max(12, Math.hypot(ox, oz)) + 1e-6);
        },
      ),
      { numRuns: 300 },
    );
  });
  it("the stepped orb is always outside the keep-out of the default camera and of random cameras", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    const check = (cx: number, cy: number, cz: number, ms: number): void => {
      ctx.camValid = true;
      ctx.camX = cx;
      ctx.camY = cy;
      ctx.camZ = cz;
      ctx.keepR = R;
      run(sm, ms, (m) => expect(Math.hypot(m.out.x - cx, m.out.y - cy, m.out.z - cz)).toBeGreaterThanOrEqual(R + CAMERA_MARGIN - 1e-6));
    };
    check(0, 30, 27, 20_000);
    fc.assert(
      fc.property(fc.double({ min: -25, max: 25, noNaN: true }), fc.double({ min: 1, max: 40, noNaN: true }), fc.double({ min: -25, max: 25, noNaN: true }), (x, y, z) => check(x, y, z, 800)),
      { numRuns: 100 },
    );
  });
  it("a camera that sits still is never moved: the orb moves instead; the guard moves the camera only when the orb is on it", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    ctx.camValid = true;
    ctx.camX = 3;
    ctx.camY = 4;
    ctx.camZ = 3;
    ctx.keepR = R;
    run(sm, 30_000);
    const cam: [number, number, number] = [3, 4, 3];
    const live = orbKeepOutAt(sm.out.x, sm.out.y, sm.out.z, R);
    expect(guardCamera(cam, [], live)).toEqual(cam);
  });
  it("guardCamera keeps the camera outside the sphere around the orb wherever the orb is", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -15, max: 15, noNaN: true }),
        fc.double({ min: 2, max: 8, noNaN: true }),
        fc.double({ min: -15, max: 15, noNaN: true }),
        fc.double({ min: -15, max: 15, noNaN: true }),
        fc.double({ min: 1, max: 30, noNaN: true }),
        fc.double({ min: -15, max: 15, noNaN: true }),
        (ox, oy, oz, cx, cy, cz) => {
          const live = orbKeepOutAt(ox, oy, oz, R);
          const p = guardCamera([cx, cy, cz], obstacles, live);
          expect(Math.hypot(p[0] - ox, p[1] - oy, p[2] - oz)).toBeGreaterThanOrEqual(R - 1e-6);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("stares", () => {
  it("start 8-15 s apart, last 2-3 s, pick a visible Citizen and put the orb above it before the beam turns on", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    const begins: number[] = [];
    const holds: { start: number; end: number; path: string }[] = [];
    let lastCount = 0;
    let lastPhaseHold = false;
    let beamBeforeAbove = false;
    run(sm, 240_000, (m) => {
      if (m.s.stareCount !== lastCount) {
        lastCount = m.s.stareCount;
        begins.push(m.now);
        const gap = m.s.nextStareAt - m.now;
        expect(gap).toBeGreaterThanOrEqual(STARE_GAP_MIN_MS - 1e-6);
        expect(gap).toBeLessThanOrEqual(STARE_GAP_MAX_MS + 1e-6);
      }
      const inHold = m.s.act === ACT_STARE && m.out.beam === BEAM_STARE;
      if (m.s.act === ACT_STARE && m.s.holdStart > 0 && !lastPhaseHold && m.s.holdEnd > m.now) holds.push({ start: m.s.holdStart, end: m.s.holdEnd, path: m.s.path });
      lastPhaseHold = m.s.act === ACT_STARE && m.s.holdEnd > m.now;
      if (inHold) {
        const i = m.ctx.index.get(m.s.path)!;
        expect(m.ctx.villVisible[i]).toBe(1);
        if (Math.hypot(m.out.x - m.ctx.villX[i]!, m.out.z - m.ctx.villZ[i]!) > 1e-3) beamBeforeAbove = true;
        expect(m.out.tx).toBeCloseTo(m.ctx.villX[i]!, 3);
        expect(getOrbWatch().starePath).toBe(m.s.path);
      }
    });
    expect(begins.length).toBeGreaterThan(10);
    for (let i = 1; i < begins.length; i++) {
      // Gaps between starts follow the seeded 8-15 s schedule (checked above per stare); allow the frame size.
      expect(begins[i]! - begins[i - 1]!).toBeGreaterThanOrEqual(STARE_GAP_MIN_MS - FRAME);
    }
    expect(beamBeforeAbove).toBe(false);
    expect(holds.length).toBeGreaterThan(8);
    for (const h of holds) {
      expect(h.end - h.start).toBeGreaterThanOrEqual(STARE_MIN_MS - 1e-6);
      expect(h.end - h.start).toBeLessThanOrEqual(STARE_MAX_MS + 1e-6);
    }
  });
  it("is deterministic: the same seed and clock give the same stares", () => {
    const log = (): string[] => {
      resetOrbCommands(orbCommands);
      const sm = sim(makeCtx());
      const seen: string[] = [];
      run(sm, 120_000, (m) => {
        if (m.out.beam === BEAM_STARE && seen[seen.length - 1] !== m.s.path) seen.push(m.s.path);
      });
      return seen;
    };
    const a = log();
    expect(a.length).toBeGreaterThan(4);
    expect(log()).toEqual(a);
  });
  it("prefers healthy Citizens and never stares at one that is outdoors-invisible", () => {
    const ctx = makeCtx();
    for (let i = 0; i < ctx.n; i += 2) ctx.sick[i] = 1;
    for (let i = 1; i < ctx.n; i += 7) (ctx.villVisible as Uint8Array)[i] = 0;
    const sm = sim(ctx);
    run(sm, 200_000, (m) => {
      if (m.out.beam !== BEAM_STARE) return;
      const i = ctx.index.get(m.s.path)!;
      expect(ctx.sick[i]).toBe(0);
      expect(ctx.villVisible[i]).toBe(1);
    });
  });
  it("freezes the stared-at Citizen through the shared store while it lasts", () => {
    const sm = sim(makeCtx());
    let on = 0;
    let off = 0;
    run(sm, 90_000, (m) => {
      const w = getOrbWatch();
      if (m.out.beam === BEAM_STARE) {
        on++;
        expect(w.starePath).toBe(m.s.path);
      } else if (m.s.act !== ACT_STARE) {
        off++;
        expect(w.starePath === "" || m.now >= w.stareStartMs + w.stareDurationMs).toBe(true);
      }
    });
    expect(on).toBeGreaterThan(100);
    expect(off).toBeGreaterThan(100);
  });
});

describe("sickness: fly, zap, then the lightning", () => {
  const houses = (ctx: OrbCtx): Map<string, readonly [number, number]> => {
    const m = new Map<string, readonly [number, number]>();
    ctx.paths.forEach((p, i) => m.set(p, [ctx.houseX[i]!, ctx.houseZ[i]!]));
    return m;
  };
  it("arrives within about 2 s, zaps for 0.4-0.6 s, and the flash lands as the zap ends, within 2.5 s of the sickness", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 3000);
    const path = ctx.paths[40]!;
    const t0 = sm.now;
    queuePush(orbCommands.sick, path, t0);
    const director = new StormDirector(STORM_SEED);
    const landed: Strike[] = [];
    const buf: Strike[] = new Array<Strike>(8);
    let arrived = -1;
    let zapStart = -1;
    let zapEnd = -1;
    let flashAt = -1;
    let aimed = Infinity;
    run(sm, 4000, (m) => {
      if (m.out.beam === BEAM_ZAP) {
        if (zapStart < 0) zapStart = m.now;
        aimed = Math.min(aimed, Math.hypot(m.out.tx - ctx.houseX[40]!, m.out.tz - ctx.houseZ[40]!));
        zapEnd = m.now;
        expect(m.out.crackle).toBe(true);
      }
      if (arrived < 0 && m.s.act === ACT_ZAP && m.s.holdStart > 0) arrived = m.s.holdStart - t0;
      const n = landDueSick(orbCommands, m.now, m.now, houses(ctx), director, buf);
      for (let i = 0; i < n; i++) {
        landed.push(buf[i]!);
        flashAt = buf[i]!.flashAt[0]!;
      }
    });
    expect(arrived).toBeGreaterThan(0);
    expect(arrived).toBeLessThanOrEqual(ZAP_FLY_MAX_MS + FRAME);
    expect(zapEnd - zapStart).toBeGreaterThanOrEqual(400);
    expect(zapEnd - zapStart).toBeLessThanOrEqual(600);
    expect(landed).toHaveLength(1);
    // The flash is not before the zap ends (to the frame) and not later than 2.5 s after the sickness.
    expect(flashAt).toBeGreaterThanOrEqual(zapStart + ZAP_MS - FRAME);
    expect(flashAt - t0).toBeLessThanOrEqual(2500);
    // The beam goes to the house.
    expect(aimed).toBeLessThan(1e-3);
  });
  it("interrupts a stare and a roam leg, and many sick houses at once still keep the 3 flashes per second cap and the deadline", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    expect(until(sm, 60_000, (m) => m.s.act === ACT_STARE && m.out.beam === BEAM_STARE)).toBeGreaterThan(0);
    const t0 = sm.now;
    const director = new StormDirector(STORM_SEED);
    for (const i of [3, 9, 15, 21, 27, 33]) queuePush(orbCommands.sick, ctx.paths[i]!, t0);
    const flashes: number[] = [];
    const buf: Strike[] = new Array<Strike>(16);
    let first = -1;
    run(sm, 6000, (m) => {
      if (first < 0 && m.s.act === ACT_ZAP) {
        first = m.now - t0;
        // The stare is over the moment the zap starts.
        expect(getOrbWatch().starePath).toBe("");
      }
      const n = landDueSick(orbCommands, m.now, m.now, houses(ctx), director, buf);
      for (let i = 0; i < n; i++) flashes.push(...buf[i]!.flashAt);
    });
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(FRAME * 3);
    expect(flashes.length).toBeGreaterThanOrEqual(6);
    const sorted = [...flashes].sort((a, b) => a - b);
    for (let i = 0; i + FLASH_CAP < sorted.length; i++) expect(sorted[i + FLASH_CAP]! - sorted[i]!).toBeGreaterThanOrEqual(FLASH_WINDOW_MS - 1e-6);
    // The first strike is at its house by the zap; every one is within 2.5 s plus the cap's own delay of the sickness.
    expect(sorted[0]! - t0).toBeLessThanOrEqual(2500);
  });
  it("a strike still lands by the deadline when the orb never gets to the house", () => {
    const ctx = makeCtx();
    const director = new StormDirector(STORM_SEED);
    queuePush(orbCommands.sick, ctx.paths[2]!, 1000);
    const buf: Strike[] = new Array<Strike>(4);
    expect(landDueSick(orbCommands, 1000 + 2199, 5000, houses(ctx), director, buf)).toBe(0);
    expect(landDueSick(orbCommands, 1000 + 2200, 5000, houses(ctx), director, buf)).toBe(1);
    expect(orbCommands.sick.n).toBe(0);
  });
  it("a house that is gone is dropped without a zap", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    queuePush(orbCommands.sick, "src/not-here.ts", sm.now);
    run(sm, 500);
    expect(sm.s.act).not.toBe(ACT_ZAP);
  });
});

describe("heal, Tombstone, MCP spotlight", () => {
  it("visits a healed Citizen with a soft gold beam of about 1.5 s, no crackle", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 2000);
    queuePush(orbCommands.heal, ctx.paths[10]!, -1);
    let on = 0;
    let crackle = false;
    run(sm, 8000, (m) => {
      if (m.out.beam === BEAM_HEAL) {
        on++;
        crackle ||= m.out.crackle;
        expect(m.out.tx).toBeCloseTo(ctx.villX[10]!, 3);
      }
    });
    expect(on * FRAME).toBeGreaterThan(HEAL_MS * 0.6);
    expect(on * FRAME).toBeLessThanOrEqual(HEAL_MS + 2 * FRAME);
    expect(crackle).toBe(false);
  });
  it("hovers over a new Tombstone for about 2 s with no beam or a very faint one", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 2000);
    queuePush(orbCommands.tomb, "src/gone.ts", -1);
    const tomb = ctx.tombs.get("src/gone.ts")!;
    let held = 0;
    let peak = 0;
    run(sm, 10_000, (m) => {
      if (m.s.act !== ACT_TOMB) return;
      if (m.s.holdStart > 0 && m.now >= m.s.holdStart && m.now < m.s.holdEnd) {
        held++;
        expect(Math.hypot(m.out.x - tomb.x, m.out.z - tomb.z)).toBeLessThan(1e-3);
      }
      peak = Math.max(peak, m.out.beam === BEAM_TOMB ? m.out.amount : 0);
    });
    expect(held * FRAME).toBeGreaterThanOrEqual(TOMB_MS - 2 * FRAME);
    expect(held * FRAME).toBeLessThanOrEqual(TOMB_MS + 2 * FRAME);
    expect(peak).toBeLessThanOrEqual(0.3);
  });
  it("a focus request flies to the file and holds a wide spotlight for 5 s, then goes back to roaming", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 2000);
    pushFocus(ctx.paths[20]!, 0);
    let on = 0;
    run(sm, 14_000, (m) => {
      if (m.out.beam === BEAM_FOCUS) {
        on++;
        expect(Math.hypot(m.out.x - ctx.houseX[20]!, m.out.z - ctx.houseZ[20]!)).toBeLessThan(1e-3);
      }
    });
    expect(on * FRAME).toBeGreaterThan(FOCUS_HOLD_MS - 1000);
    expect(on * FRAME).toBeLessThanOrEqual(FOCUS_HOLD_MS + FRAME);
    expect(orbCommands.focusPath).toBe("");
  });
  it("a focus on a Tombstone works and an unknown path is ignored", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    pushFocus("src/gone.ts", 0);
    expect(until(sm, 6000, (m) => m.out.beam === BEAM_FOCUS)).toBeGreaterThan(0);
    pushFocus("src/unknown.ts", 0);
    run(sm, 100);
    expect(orbCommands.focusPath).toBe("");
  });
  it("drops a focus request that waited too long (the orb was not on screen)", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    pushFocus(ctx.paths[5]!, 0);
    ctx.wallMs = 10_000;
    run(sm, 200);
    expect(orbCommands.focusPath).toBe("");
    expect(sm.s.act).not.toBe(ACT_FOCUS);
  });
});

describe("finish", () => {
  it("returns to the castle perch, stays parked, and stops roaming and staring", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 20_000);
    ctx.finished = true;
    expect(until(sm, 7000, (m) => Math.hypot(m.out.x - ORB_PERCH.x, m.out.y - ORB_PERCH.y, m.out.z - ORB_PERCH.z) < 1e-6)).toBeGreaterThan(0);
    let last = { x: sm.out.x, y: sm.out.y, z: sm.out.z };
    run(sm, 60_000, (m) => {
      expect(m.out.act).toBe(ACT_PERCH);
      expect(m.out.beam).toBe(BEAM_NONE);
      expect(getOrbWatch().starePath).toBe("");
      last = { x: m.out.x, y: m.out.y, z: m.out.z };
    });
    expect(last).toEqual({ x: ORB_PERCH.x, y: ORB_PERCH.y, z: ORB_PERCH.z });
  });
  it("flies back smoothly: no jump larger than a step of the leg", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 10_000);
    ctx.finished = true;
    let prev = { x: sm.out.x, y: sm.out.y, z: sm.out.z };
    run(sm, 8000, (m) => {
      expect(Math.hypot(m.out.x - prev.x, m.out.y - prev.y, m.out.z - prev.z)).toBeLessThan(0.3);
      prev = { x: m.out.x, y: m.out.y, z: m.out.z };
    });
  });
});

describe("priorities", () => {
  it("zap > focus > heal > tombstone > stare > roam", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    run(sm, 1000);
    queuePush(orbCommands.tomb, "src/gone.ts", -1);
    queuePush(orbCommands.heal, ctx.paths[1]!, -1);
    pushFocus(ctx.paths[2]!, 0);
    queuePush(orbCommands.sick, ctx.paths[3]!, sm.now);
    const order: number[] = [];
    run(sm, 25_000, (m) => {
      if (m.s.phase === 1 && m.s.act !== ACT_ROAM && order[order.length - 1] !== m.s.act) order.push(m.s.act);
    });
    expect(order.slice(0, 4)).toEqual([ACT_ZAP, ACT_FOCUS, ACT_HEAL, ACT_TOMB]);
  });
  it("a zap interrupts a stare, a spotlight and a heal; a heal does not interrupt a spotlight", () => {
    const ctx = makeCtx();
    const sm = sim(ctx);
    pushFocus(ctx.paths[2]!, 0);
    expect(until(sm, 6000, (m) => m.s.act === ACT_FOCUS && m.s.phase === 1)).toBeGreaterThan(0);
    queuePush(orbCommands.heal, ctx.paths[4]!, -1);
    run(sm, 500);
    expect(sm.s.act).toBe(ACT_FOCUS);
    queuePush(orbCommands.sick, ctx.paths[6]!, sm.now);
    run(sm, FRAME * 2);
    expect(sm.s.act).toBe(ACT_ZAP);
  });
  it("a roaming orb with nothing queued starts no act but the stare", () => {
    const sm = sim(makeCtx());
    const acts = new Set<number>();
    run(sm, 100_000, (m) => acts.add(m.s.act));
    expect([...acts].sort()).toEqual([ACT_ROAM, ACT_STARE]);
  });
});

describe("reduced motion and the Low tier", () => {
  it("reduced motion: no crackle, steady beams (only fades), a slower roam", () => {
    const ctx = makeCtx({ reduced: true });
    const sm = sim(ctx);
    run(sm, 2000);
    queuePush(orbCommands.sick, ctx.paths[8]!, sm.now);
    const amounts: number[] = [];
    run(sm, 4000, (m) => {
      expect(m.out.crackle).toBe(false);
      if (m.out.beam === BEAM_ZAP) amounts.push(m.out.amount);
    });
    expect(amounts.length).toBeGreaterThan(10);
    // Fades only: the amount never jumps between frames.
    for (let i = 1; i < amounts.length; i++) expect(Math.abs(amounts[i]! - amounts[i - 1]!)).toBeLessThan(0.5);
    expect(ROAM_SPEED_REDUCED).toBeLessThan(ROAM_SPEED);
  });
  it("Low tier: every act happens and the orb moves, but no beam is ever drawn", () => {
    const ctx = makeCtx({ beams: false });
    const sm = sim(ctx);
    const acts = new Set<number>();
    pushFocus(ctx.paths[2]!, 0);
    queuePush(orbCommands.heal, ctx.paths[1]!, -1);
    queuePush(orbCommands.tomb, "src/gone.ts", -1);
    queuePush(orbCommands.sick, ctx.paths[3]!, sm.now);
    let moved = 0;
    let prev = { x: sm.out.x, z: sm.out.z };
    run(sm, 60_000, (m) => {
      expect(m.out.beam).toBe(BEAM_NONE);
      acts.add(m.s.act);
      if (Math.hypot(m.out.x - prev.x, m.out.z - prev.z) > 1e-4) moved++;
      prev = { x: m.out.x, z: m.out.z };
    });
    for (const a of [ACT_ZAP, ACT_FOCUS, ACT_HEAL, ACT_TOMB, ACT_STARE]) expect(acts.has(a)).toBe(true);
    expect(moved).toBeGreaterThan(1000);
  });
});

describe("command queues", () => {
  it("drop the oldest when full and keep the order", () => {
    const q = newQueue();
    for (let i = 0; i < 20; i++) queuePush(q, `p${i}`, i);
    expect(q.n).toBe(16);
    expect(q.path[0]).toBe("p4");
    expect(q.path[15]).toBe("p19");
  });
});

describe("allocation", () => {
  it("a frame of the orb (roam, a zap, a heal and the camera push) allocates next to nothing", async () => {
    const ctx = makeCtx();
    ctx.camValid = true;
    ctx.camX = 0;
    ctx.camY = 6;
    ctx.camZ = 4;
    ctx.keepR = orbKeepOutRadius(REFERENCE_FOV);
    const sm = sim(ctx);
    const frame = (): void => {
      sm.now += FRAME;
      orbStep(sm.s, orbCommands, sm.now, ctx, sm.out);
    };
    for (let i = 0; i < 20_000; i++) frame();
    const frames = 2000;
    const bytes = await allocatedBytes(() => {
      for (let i = 0; i < frames; i++) frame();
    }, 4096);
    // Numbers stored in object fields may be boxed (16 bytes); no object, array or string is built (the stare pick runs every 8-15 s).
    expect(bytes / frames).toBeLessThan(200);
  }, 60_000);
});
