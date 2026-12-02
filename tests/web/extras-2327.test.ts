// Task 23.27: spooky extras (window eyes, grave mist and rising ghosts, bat burst and crow scatter, the JINX fog roll and first
// thunder), the bold citizen outline and Director_Mode's orb shot. Pure parts of the web layer.
// **Validates: Requirements 7.10, 8.5, 17.2, 18.1, 6.5**
// Feature: haunted-chronicle, task 23.27
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { Snapshot } from "@core/types";
import { deriveWindows } from "@core/cursed-scene";
import { WATER_RING_WIDTH } from "@core/scenery";
import { EYE_BLINK_MS, EYE_CAP, EYE_DURATION_MS, EYE_FADE_MS, EYE_PEAK, EYE_PERIOD_MS, eyeAt, eyePlan, newEyeLook } from "../../src/web/scene/eyes";
import { eyeWindows, makeEyeMaterial, stepEyes } from "../../src/web/scene/WindowEyes";
import { FOG_PUFFS, GRAVE_MIST_CAP, GRAVE_MIST_PER_GRAVE, fogPose, fogPuffs, graveMistPuffs } from "../../src/web/scene/fogMath";
import { GHOST_CAP, newGhostPool } from "../../src/web/scene/ghostPool";
import { RISE_ALPHA, RISE_MAX, RISE_MS, RISE_SLOT_MS, newRiseLook, newRisePlan, newRiseRig, resetRisers, riseLook, risePlan, stepRisers } from "../../src/web/scene/graveLife";
import {
  BAT_BURST_MS,
  BAT_BURST_RANGE,
  BAT_STRIKE_RANGE,
  CROW_STRIKE_RANGE,
  batBurstAmount,
  batBurstOffset,
  batsStartled,
  crowStartled,
  newOffset,
} from "../../src/web/scene/startle";
import { CROW_STRIKE_AWAY_MS, INITIAL_CROW, crowPose, crowScare, crowState, keepCrowFromCamera, newCrowPose, type Perch } from "../../src/web/scene/lifeMath";
import { BAT_MIN_CAMERA_DISTANCE, keepAwayFrom } from "../../src/web/scene/sceneMath";
import {
  FOG_EDGE_R01,
  JINX_FOG_ROLL_MS,
  JINX_INTRO_MS,
  JINX_RAIN_RAMP_MS,
  jinxFirstThunderMs,
  jinxFogRoll,
  jinxRainGate,
  puffRollScale,
} from "../../src/web/scene/jinxIntro";
import { beginJinxIntro, jinxIntroElapsed, resetJinxIntro } from "../../src/web/state/jinxIntro";
import { resetStormClock, stormElapsedMs } from "../../src/web/state/storm";
import { stormDirector } from "../../src/web/state/stormFx";
import { FIRST_STRIKE_MAX_MS, FIRST_STRIKE_MIN_MS, STORM_SEED, strikeTimeMs } from "../../src/web/scene/weather";
import { FLASH_CAP, FLASH_WINDOW_MS, StormDirector } from "../../src/web/scene/strikes";
import { OUTLINE_MAX_PX, OUTLINE_MIN_PX, OUTLINE_PX, outlinePush, outlineScreenPx, outlineWorldWidth } from "../../src/web/scene/cartoon";
import { OUTLINE_MATERIAL_PARAMS } from "../../src/web/scene/Citizen";
import { villagerHeight, villagerLayout } from "../../src/web/scene/walking";
import { REFERENCE_FOV, defaultFraming, guardCamera, islandRadiusOf, orbKeepOutAt, orbKeepOutRadius } from "../../src/web/scene/camera";
import {
  MOVE_MS,
  ORB_FOLLOW_MIN,
  SHOT_MS,
  SHOT_ORDER,
  directorFrame,
  directorShots,
  directorTotalMs,
  newFollowHeading,
  orbFollowDistance,
  orbFollowPose,
  stepFollowHeading,
  type Pose,
  type Vec3,
} from "../../src/web/scene/director";
import { ORB_SHOT_CUT_MS, ORB_SHOT_LEAD_MS, newOrbShotRig, orbShotPose, orbShotStartMs, resetOrbShot } from "../../src/web/scene/camera/orbShot";
import { orbCommands, resetOrbCommands } from "../../src/web/state/orbCommands";
import { resetOrbWatch, setOrbPosition, setOrbSubject, startStare, endStare } from "../../src/web/state/orbWatch";
import { ACT_ROAM, ACT_STARE } from "../../src/web/scene/orbDirector";
import { drawCallBudget, drawGroups } from "../../src/web/scene/drawBudget";
import { getStartle, recordStartle, resetStartle } from "../../src/web/state/startle";

const RUNS = { numRuns: 100 };

// ---- A 250-file village with a sick file, a secret and a grave ----------------------------------------------------------

function village(files: number): Snapshot {
  const dirs = ["api", "auth", "billing", "ui", "db", "utils", "jobs", "search", "mail", "admin"];
  const paths: string[] = [];
  for (let i = 0; i < files; i++) paths.push(`src/${dirs[i % dirs.length]}/f${Math.floor(i / dirs.length)}.ts`);
  return {
    projectName: "p",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: paths.slice(1).map((to, i) => ({ from: paths[i]!, to })),
    tasks: [
      { specName: "s", line: 1, text: "Build src/billing", done: false, optional: false },
      { specName: "s", line: 2, text: "Wire src/search", done: false, optional: false },
    ],
    testFailures: [{ testFile: "src/auth/f5.ts", message: "boom", stackFrames: [] }],
    secretFindings: [{ path: "src/api/f2.ts", line: 3, pattern: "aws" }],
  };
}
const world = applyPromptSignal(deriveWorldState(village(250), null, { nowMs: 0 }).world, { nowMs: 1 }).world;
const cursed = cursedView(world, "p");
const cozy = cozyView(world, "p");

// ---- Glowing eyes in sick windows -----------------------------------------------------------------------------------------

describe("eyes in the windows of sick houses", () => {
  it("only sick windows get eyes, the same set every time, at most EYE_CAP", () => {
    const windows = deriveWindows(cursed);
    const sick = windows.filter((w) => w.state === "sick");
    expect(sick.length).toBeGreaterThan(0);
    const set = eyeWindows(windows);
    expect(set.length).toBe(Math.min(EYE_CAP, sick.length));
    for (const w of set) expect(w.state).toBe("sick");
    expect(eyeWindows(windows).map((w) => w.path)).toEqual(set.map((w) => w.path));
    // Never a window that is not sick.
    expect(eyeWindows(windows.map((w) => ({ ...w, state: "dark" as const })))).toEqual([]);
    expect(eyeWindows(Array.from({ length: 200 }, (_, i) => ({ path: `f${i}`, tile: { q: i, r: 0 }, state: "sick" as const, flicker: false }))).length).toBe(EYE_CAP);
  });

  it("is deterministic from the seed, and the plan stays in the 6-20 s gap and 2-3 s stay", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), (seed) => {
        const a = eyePlan(seed);
        expect(eyePlan(seed)).toEqual(a);
        expect(a.periodMs).toBeGreaterThanOrEqual(EYE_PERIOD_MS[0]);
        expect(a.periodMs).toBeLessThanOrEqual(EYE_PERIOD_MS[1]);
        expect(a.durationMs).toBeGreaterThanOrEqual(EYE_DURATION_MS[0]);
        expect(a.durationMs).toBeLessThanOrEqual(EYE_DURATION_MS[1]);
        expect([1, 2]).toContain(a.blinks);
      }),
      RUNS,
    );
  });

  it("shows for 2-3 s per period, fades, blinks once or twice, and is gone in between", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), (seed) => {
        const plan = eyePlan(seed);
        const look = newEyeLook();
        let shown = 0;
        let blinks = 0;
        let wasClosing = false;
        let maxAlpha = 0;
        let bad = 0;
        const step = 20;
        const span = plan.periodMs;
        for (let t = 0; t < span; t += step) {
          eyeAt(plan, t - plan.phaseMs, false, look);
          if (look.alpha > 0) shown += step;
          maxAlpha = Math.max(maxAlpha, look.alpha);
          if (look.alpha < 0 || look.alpha > EYE_PEAK + 1e-9) bad++;
          const closing = look.open < 0.5;
          if (closing && !wasClosing) blinks++;
          wasClosing = closing;
          // A blink only happens while the eyes are there.
          if (look.open < 1 && !(look.alpha > 0)) bad++;
        }
        expect(bad).toBe(0);
        expect(shown).toBeGreaterThanOrEqual(plan.durationMs - 2 * step);
        expect(shown).toBeLessThanOrEqual(plan.durationMs + 2 * step);
        expect(shown).toBeLessThan(span);
        expect(blinks).toBe(plan.blinks);
        expect(maxAlpha).toBeGreaterThan(0.5);
        // The blink starts and ends inside the stay, after the fade-in.
        expect(plan.blinkAt1).toBeGreaterThan(EYE_FADE_MS);
        expect(plan.blinkAt2 + EYE_BLINK_MS).toBeLessThan(plan.durationMs - EYE_FADE_MS);
        expect(plan.blinkAt1 + EYE_BLINK_MS).toBeLessThan(plan.blinkAt2);
      }),
      RUNS,
    );
  });

  it("repeats every period, and shows nothing under reduced motion", () => {
    const plan = eyePlan(12345);
    const a = newEyeLook();
    const b = newEyeLook();
    for (let t = 0; t < plan.durationMs; t += 97) {
      expect(eyeAt(plan, t, false, a)).toEqual(eyeAt(plan, t + plan.periodMs * 3, false, b));
      expect(eyeAt(plan, t, true, a)).toEqual({ alpha: 0, open: 1 });
    }
    const rig = { plans: [plan], look: newEyeLook(), lit: false };
    const attr = new Float32Array(3);
    let any = false;
    for (let t = 0; t < 40000; t += 100) any = stepEyes(rig, attr, t, false) || any;
    expect(any).toBe(true);
    for (let t = 0; t < 40000; t += 100) {
      expect(stepEyes(rig, attr, t, true)).toBe(false);
      expect(attr[0]).toBe(0);
    }
  });

  it("is one additive mesh that writes no depth, and only the Cursed view draws it (one draw)", () => {
    const m = makeEyeMaterial();
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.toneMapped).toBe(false);
    const calls = (v: typeof cursed) => drawGroups(v, () => 1).filter((g) => g.name === "window-eyes").map((g) => g.calls);
    expect(calls(cursed)).toEqual([1]);
    expect(calls(cozy)).toEqual([]);
    const src = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "CursedAtmosphere.tsx"), "utf8");
    expect(src).toContain('if (view.ambience !== "night") return null;');
    expect(src).toContain("<WindowEyes");
  });
});

// ---- Mist over the graves and ghosts rising from them -----------------------------------------------------------------------

describe("mist over the graves", () => {
  const anchors = Array.from({ length: 40 }, (_, i) => ({ x: i * 1.7 - 20, z: (i % 7) - 3, seed: i * 97 + 5 }));
  it("hugs the stones: low, close to its anchor, two puffs per grave, never more than the cap", () => {
    const land = 30;
    const puffs = graveMistPuffs(anchors, land);
    expect(puffs.length).toBe(GRAVE_MIST_CAP);
    expect(GRAVE_MIST_PER_GRAVE).toBe(2);
    puffs.forEach((p, i) => {
      const a = anchors[Math.floor(i / GRAVE_MIST_PER_GRAVE)]!;
      expect(Math.hypot(p.x - a.x, p.z - a.z)).toBeLessThanOrEqual(0.55 + 1e-9);
      expect(p.y + p.height / 2).toBeLessThan(0.35);
      expect(p.travel).toBeLessThan(1);
    });
    expect(graveMistPuffs(anchors.slice(0, 3), land).length).toBe(6);
    expect(graveMistPuffs([], land)).toEqual([]);
    expect(graveMistPuffs(anchors, land, 7).length).toBe(7);
    expect(graveMistPuffs(anchors, land, 1000).length).toBe(GRAVE_MIST_CAP);
    expect(graveMistPuffs(anchors, land)).toEqual(puffs);
  });

  it("adds a small share to the fog: the fog total stays within the High count plus the cap, and the puffs creep less", () => {
    expect(FOG_PUFFS.high + GRAVE_MIST_CAP).toBeLessThan(400);
    const p = graveMistPuffs(anchors, 30)[0]!;
    const wind = { dirX: 1, dirZ: 0, strength: 1 };
    let far = 0;
    const out = { x: 0, z: 0, scale: 1 };
    for (let t = 0; t < 60; t += 1) {
      fogPose(p, t, wind, out);
      far = Math.max(far, Math.hypot(out.x - p.x, out.z - p.z));
    }
    expect(far).toBeLessThan(0.8);
    const fog = fogPuffs(10, 20)[0]!;
    expect(fog.travel).toBeUndefined();
  });
});

describe("ghosts rising from graves", () => {
  const seeds = (n: number): number[] => Array.from({ length: n }, (_, i) => i * 7919 + 13);
  const spots = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: 0, z: -i }));

  it("is deterministic, one ghost per quiet or busy lane, and starts and ends inside its slot", () => {
    const s = seeds(9);
    for (let slot = 0; slot < 200; slot++) {
      for (let lane = 0; lane < RISE_MAX; lane++) {
        const a = risePlan(slot, lane, s, newRisePlan());
        expect(risePlan(slot, lane, s, newRisePlan())).toEqual(a);
        if (a.grave < 0) continue;
        expect(a.grave).toBeLessThan(s.length);
        expect(a.startMs).toBeGreaterThanOrEqual(slot * RISE_SLOT_MS);
        expect(a.startMs + RISE_MS).toBeLessThan((slot + 1) * RISE_SLOT_MS);
      }
    }
    expect(risePlan(3, 0, [], newRisePlan()).grave).toBe(-1);
  });

  it("never has more than RISE_MAX ghosts at once, whatever the number of graves, and never beyond the pool cap", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), fc.integer({ min: 1, max: 6 }), (n, cap) => {
        const pool = newGhostPool(cap);
        const rig = newRiseRig();
        const s = seeds(n);
        const sp = spots(n);
        let most = 0;
        let alpha = 0;
        for (let t = 0; t < 120_000; t += 500) {
          stepRisers(rig, t, s, sp, false, 1, pool);
          most = Math.max(most, pool.live);
          for (let i = 0; i < pool.alpha.length; i++) alpha = Math.max(alpha, pool.alpha[i]!);
        }
        expect(most).toBeLessThanOrEqual(Math.min(cap, RISE_MAX));
        expect(most).toBeGreaterThan(0);
        expect(alpha).toBeLessThanOrEqual(RISE_ALPHA + 1e-6);
        resetRisers(rig, pool);
        expect(pool.live).toBe(0);
      }),
      RUNS,
    );
    expect(GHOST_CAP).toBeGreaterThanOrEqual(RISE_MAX + 8);
  });

  it("rises, drifts and fades from its grave, and shows nothing under reduced motion", () => {
    const plan = risePlan(0, 0, [1], newRisePlan());
    // Find a slot where lane 0 is busy.
    let slot = 0;
    while (risePlan(slot, 0, [1], plan).grave < 0) slot++;
    const look = newRiseLook();
    riseLook(plan, plan.startMs + 1, false, look);
    expect(look.progress).toBeGreaterThanOrEqual(0);
    const early = { ...riseLook(plan, plan.startMs + RISE_MS * 0.3, false, look) };
    const late = { ...riseLook(plan, plan.startMs + RISE_MS * 0.9, false, look) };
    expect(late.rise).toBeGreaterThan(early.rise);
    expect(late.alpha).toBeLessThan(early.alpha);
    expect(riseLook(plan, plan.startMs - 1, false, look).progress).toBe(-1);
    expect(riseLook(plan, plan.startMs + RISE_MS, false, look).progress).toBe(-1);
    expect(riseLook(plan, plan.startMs + RISE_MS * 0.3, true, look).progress).toBe(-1);
    const pool = newGhostPool(8);
    const rig = newRiseRig();
    for (let t = 0; t < 120_000; t += 250) {
      stepRisers(rig, t, [1, 2, 3], spots(3), true, 1, pool);
      expect(pool.live).toBe(0);
    }
  });
});

// ---- Bats and crows startled by a strike -------------------------------------------------------------------------------------

describe("bats burst from the tower on a nearby strike", () => {
  it("nearby rule: bats within 1.8 island radii of the castle, crows within 0.55 radii of their fence", () => {
    const R = 20;
    expect(BAT_STRIKE_RANGE).toBe(1.8);
    expect(CROW_STRIKE_RANGE).toBe(0.55);
    // Every strike the storm makes (random ones land at 1.1-1.6 R from the centre) startles the bats.
    for (const d of [0, 10, 1.1 * R, 1.6 * R]) expect(batsStartled(d, 0, 0, 0, R)).toBe(true);
    expect(batsStartled(2.5 * R, 0, 0, 0, R)).toBe(false);
    expect(crowStartled(0, 0, 0.5 * R, 0, R)).toBe(true);
    expect(crowStartled(0, 0, 0.6 * R, 0, R)).toBe(false);
  });

  it("scatters fast, stays out a moment and is back in its orbit within a few seconds, none under reduced motion", () => {
    expect(batBurstAmount(-5, false)).toBe(0);
    expect(batBurstAmount(0, false)).toBe(0);
    expect(batBurstAmount(350, false)).toBeCloseTo(1);
    expect(batBurstAmount(1000, false)).toBe(1);
    expect(batBurstAmount(BAT_BURST_MS, false)).toBe(0);
    expect(BAT_BURST_MS).toBeGreaterThan(3000);
    expect(BAT_BURST_MS).toBeLessThanOrEqual(6000);
    fc.assert(
      fc.property(fc.double({ min: -1000, max: 10_000, noNaN: true }), (age) => {
        const a = batBurstAmount(age, false);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(1);
        expect(batBurstAmount(age, true)).toBe(0);
      }),
      RUNS,
    );
    // Out quickly (monotone up), back down slowly (monotone down).
    let prev = 0;
    for (let t = 0; t <= 350; t += 10) {
      const a = batBurstAmount(t, false);
      expect(a).toBeGreaterThanOrEqual(prev);
      prev = a;
    }
    for (let t = 1550; t < BAT_BURST_MS; t += 25) {
      const a = batBurstAmount(t, false);
      expect(a).toBeLessThanOrEqual(prev + 1e-12);
      prev = a;
    }
    expect(batBurstAmount(400, false)).toBeGreaterThan(0.99);
  });

  it("each bat leaves in its own direction, up to BAT_BURST_RANGE, and the offset is zero at amount 0", () => {
    const o = newOffset();
    const dirs = new Set<string>();
    for (let i = 0; i < 12; i++) {
      batBurstOffset(i, 1, o);
      expect(Math.hypot(o.x, o.z)).toBeLessThanOrEqual(BAT_BURST_RANGE + 1e-9);
      expect(o.y).toBeGreaterThan(0);
      dirs.add(o.x.toFixed(2));
      batBurstOffset(i, 0, o);
      expect([Math.abs(o.x), o.y, Math.abs(o.z)]).toEqual([0, 0, 0]);
    }
    expect(dirs.size).toBeGreaterThan(8);
  });

  it("a scattered bat never ends up near the camera (the same push the flock applies)", () => {
    fc.assert(
      fc.property(fc.double({ min: -30, max: 30, noNaN: true }), fc.double({ min: 0, max: 40, noNaN: true }), fc.double({ min: -30, max: 30, noNaN: true }), fc.integer({ min: 0, max: 11 }), fc.double({ min: 0, max: 1, noNaN: true }), (cx, cy, cz, i, amount) => {
        const o = batBurstOffset(i, amount, newOffset());
        const p = keepAwayFrom([3 + o.x, 6.5 + o.y, o.z], [cx, cy, cz]);
        expect(Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz)).toBeGreaterThanOrEqual(BAT_MIN_CAMERA_DISTANCE - 1e-6);
      }),
      RUNS,
    );
  });
});

describe("crows scatter from the fences on a nearby strike", () => {
  it("a perched crow takes off at once and lands again a few seconds later; one already flying is left alone", () => {
    const scared = crowScare(INITIAL_CROW, 1000);
    expect(scared).toMatchObject({ mode: "away", sinceMs: 1000, awayMs: CROW_STRIKE_AWAY_MS });
    expect(CROW_STRIKE_AWAY_MS).toBeLessThanOrEqual(6000);
    // Nobody near: it comes back after CROW_STRIKE_AWAY_MS, not before.
    expect(crowState(scared, 99, 1000 + CROW_STRIKE_AWAY_MS - 1)).toBe(scared);
    expect(crowState(scared, 99, 1000 + CROW_STRIKE_AWAY_MS)).toMatchObject({ mode: "perched" });
    const away = { mode: "away" as const, sinceMs: 500 };
    expect(crowScare(away, 2000)).toBe(away);
    // The normal flight still lasts 9 s.
    expect(crowState({ mode: "away", sinceMs: 0 }, 99, 8999)).toMatchObject({ mode: "away" });
    // Reduced motion: it stays put.
    expect(crowScare(INITIAL_CROW, 1000, true)).toBe(INITIAL_CROW);
  });

  it("flies up from its perch and is back on it by the time it lands", () => {
    const perch: Perch = { x: 4, y: 0.4, z: 2, heading: 0 };
    const pose = newCrowPose();
    const scared = crowScare(INITIAL_CROW, 0);
    expect(crowPose(perch, scared, 1500, 0, pose).flight).toBe(1);
    expect(crowPose(perch, scared, 1500, 0, pose).y).toBeGreaterThan(perch.y + 2);
    const landed = crowState(scared, 99, CROW_STRIKE_AWAY_MS);
    expect(crowPose(perch, landed, CROW_STRIKE_AWAY_MS + 2000, 0, pose)).toMatchObject({ flight: 0, x: 4, y: 0.4, z: 2 });
  });

  it("a crow in flight keeps away from the camera; one sitting does not move", () => {
    fc.assert(
      fc.property(fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: 0, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true }), (x, y, z) => {
        const p = { x: 1, y: 2.5, z: 1, flight: 1, heading: 0 };
        keepCrowFromCamera(p, x, y, z);
        expect(Math.hypot(p.x - x, p.y - y, p.z - z)).toBeGreaterThanOrEqual(5 - 1e-9);
        const sitting = { x: 1, y: 0.4, z: 1, flight: 0, heading: 0 };
        keepCrowFromCamera(sitting, 1, 0.5, 1);
        expect(sitting).toEqual({ x: 1, y: 0.4, z: 1, flight: 0, heading: 0 });
      }),
      RUNS,
    );
  });

  it("the strike store counts strikes and remembers the last one", () => {
    resetStartle();
    expect(getStartle().seq).toBe(0);
    recordStartle(5000, 3, -4, 18);
    recordStartle(9000, 1, 2, 18);
    expect(getStartle()).toMatchObject({ seq: 2, atMs: 9000, x: 1, z: 2, worldRadius: 18 });
    resetStartle();
  });
});

// ---- The JINX fog roll, first thunder and rain ----------------------------------------------------------------------------------

describe("the JINX: fog from the edges, then thunder, then rain", () => {
  afterEach(() => {
    resetJinxIntro();
    resetStormClock();
    stormDirector.reset();
  });

  it("the fog roll goes 0 to 1 over about 3 s and never falls", () => {
    expect(JINX_FOG_ROLL_MS).toBe(3000);
    expect(jinxFogRoll(0)).toBe(0);
    expect(jinxFogRoll(-100)).toBe(0);
    expect(jinxFogRoll(JINX_FOG_ROLL_MS)).toBe(1);
    expect(jinxFogRoll(10_000)).toBe(1);
    expect(jinxFogRoll(1500)).toBeCloseTo(0.5);
    let prev = 0;
    for (let t = 0; t <= 3200; t += 20) {
      const r = jinxFogRoll(t);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
    // Already cursed on load, a Preview switch and reduced motion pass no time: full at once.
    expect(jinxFogRoll(null)).toBe(1);
  });

  it("the fog comes from the edges inward: the rim first, the middle last, and every puff full at the end", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: FOG_EDGE_R01, noNaN: true }), fc.double({ min: 0, max: FOG_EDGE_R01, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, b, roll) => {
        const [inner, outer] = a < b ? [a, b] : [b, a];
        expect(puffRollScale(outer, roll)).toBeGreaterThanOrEqual(puffRollScale(inner, roll) - 1e-12);
        expect(puffRollScale(inner, 1)).toBe(1);
        expect(puffRollScale(outer, 0)).toBe(0);
        // Never shrinks as the roll goes on.
        expect(puffRollScale(inner, Math.min(1, roll + 0.1))).toBeGreaterThanOrEqual(puffRollScale(inner, roll) - 1e-12);
      }),
      RUNS,
    );
    expect(puffRollScale(1, 0.3)).toBeGreaterThan(0);
    expect(puffRollScale(0.2, 0.3)).toBe(0);
  });

  it("the first thunder lands at the end of the roll (3.2-3.5 s) and the rain rises from nothing after it", () => {
    expect(FIRST_STRIKE_MIN_MS).toBeGreaterThanOrEqual(JINX_FOG_ROLL_MS);
    expect(FIRST_STRIKE_MAX_MS).toBeLessThanOrEqual(3600);
    expect(jinxFirstThunderMs()).toBe(strikeTimeMs(STORM_SEED, 0));
    expect(jinxFirstThunderMs()).toBeGreaterThanOrEqual(3200);
    expect(jinxFirstThunderMs()).toBeLessThanOrEqual(3500);
    expect(jinxRainGate(0)).toBe(0);
    expect(jinxRainGate(jinxFirstThunderMs())).toBe(0);
    expect(jinxRainGate(jinxFirstThunderMs() + JINX_RAIN_RAMP_MS / 2)).toBeCloseTo(0.5);
    expect(jinxRainGate(jinxFirstThunderMs() + JINX_RAIN_RAMP_MS)).toBe(1);
    expect(jinxFirstThunderMs() + JINX_RAIN_RAMP_MS).toBeLessThan(JINX_INTRO_MS);
    expect(jinxRainGate(null)).toBe(1);
    let prev = 0;
    for (let t = 0; t < 9000; t += 50) {
      const g = jinxRainGate(t);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });

  it("the storm starts from zero at the JINX swap, so its first strike really is 3.2-3.5 s later", () => {
    beginJinxIntro(10_000);
    expect(stormElapsedMs(10_000)).toBe(0);
    expect(stormElapsedMs(10_000 + 3300)).toBe(3300);
    const d = stormDirector;
    // Nothing before the first strike, one at it.
    expect(d.tick(1000, 0.3, 36)).toBeNull();
    expect(d.tick(3100, 0.3, 36)).toBeNull();
    const s = d.tick(jinxFirstThunderMs() + 1, 0.3, 36);
    expect(s).not.toBeNull();
    expect(s!.flashAt[0]!).toBeGreaterThanOrEqual(3200);
  });

  it("only the real JINX has an intro: not an already cursed load, not a Preview switch, not reduced motion", () => {
    // No swap, no intro: the page loaded on a cursed village shows everything at once.
    expect(jinxIntroElapsed(false, 1234)).toBeNull();
    beginJinxIntro(5000);
    expect(jinxIntroElapsed(false, 5000)).toBe(0);
    expect(jinxIntroElapsed(false, 6500)).toBe(1500);
    expect(jinxIntroElapsed(true, 6500)).toBeNull();
    expect(jinxIntroElapsed(false, 5000 + JINX_INTRO_MS)).toBeNull();
    // It forgets itself: later reads stay null.
    expect(jinxIntroElapsed(false, 5100)).toBeNull();
    // The only caller is the Reveal swap (useJinxReveal fires onSwap for a real jinxSeq change only; a Preview switch is setMode).
    const app = readFileSync(join(__dirname, "..", "..", "src", "web", "ui", "VillageApp.tsx"), "utf8");
    expect(app.match(/beginJinxIntro\(/g)).toHaveLength(1);
    expect(app).toMatch(/useJinxReveal\([^)]*\(\) => \{\s*beginJinxIntro\(\);\s*setMode\("cursed"\);/);
    for (const f of ["scene/StormFx.tsx", "scene/GroundFog.tsx"]) {
      expect(readFileSync(join(__dirname, "..", "..", "src", "web", f), "utf8")).not.toContain("beginJinxIntro(");
    }
  });

  it("the flash cap still holds from the first strike on, with a sick strike asked right at the first thunder", () => {
    for (const extra of [0, 1, 2, 3]) {
      const d = new StormDirector(STORM_SEED);
      const starts: number[] = [];
      const note = (s: { flashAt: number[] } | null) => s && starts.push(...s.flashAt);
      for (let t = 0; t <= 20_000; t += 20) {
        const rain = jinxRainGate(t);
        note(d.tick(t, 0.25 + 0.75 * rain, 36));
        if (t >= 3300 && t < 3300 + extra * 60) note(d.requestSick(t, `src/f${t}.ts`, 3, 3));
      }
      expect(starts.length).toBeGreaterThan(0);
      starts.sort((a, b) => a - b);
      for (let i = 0; i < starts.length; i++) {
        const inWindow = starts.filter((s) => s >= starts[i]! && s < starts[i]! + FLASH_WINDOW_MS).length;
        expect(inWindow).toBeLessThanOrEqual(FLASH_CAP);
      }
    }
  });
});

// ---- The bold outline -------------------------------------------------------------------------------------------------------------

describe("the bold citizen outline (both views, one draw)", () => {
  it("is 4.5 px in a 3 to 6 px range (it was 2.5 px in 1.5 to 3.5)", () => {
    expect(OUTLINE_PX).toBe(4.5);
    expect(OUTLINE_MIN_PX).toBe(3);
    expect(OUTLINE_MAX_PX).toBe(6);
  });

  it("shows 4 to 5 px at 1920x1080 at the default camera, for a 250-file village, after the body-radius cap", () => {
    const radius = islandRadiusOf(cursed);
    const aspect = 1920 / 1080;
    const fit = defaultFraming(radius + WATER_RING_WIDTH - 0.5, REFERENCE_FOV, aspect, 1080);
    const body = villagerLayout(villagerHeight(fit.distance)).bodyRadius;
    const world = outlineWorldWidth(fit.distance, REFERENCE_FOV, 1080);
    const px = outlineScreenPx(outlinePush(world, body), fit.distance, REFERENCE_FOV, 1080);
    expect(px).toBeGreaterThanOrEqual(4);
    expect(px).toBeLessThanOrEqual(5);
    // The same village in the Cozy view fits the same island (the outline is drawn in both views).
    expect(islandRadiusOf(cozy)).toBe(radius);
  });

  it("stays between 3 and 6 px across zoom, fields of view and window heights", () => {
    fc.assert(
      fc.property(fc.double({ min: 3, max: 400, noNaN: true }), fc.constantFrom(30, 34, 45, 60), fc.integer({ min: 300, max: 2400 }), (d, fov, h) => {
        const px = outlineScreenPx(outlineWorldWidth(d, fov, h), d, fov, h);
        expect(px).toBeGreaterThanOrEqual(OUTLINE_MIN_PX - 1e-9);
        expect(px).toBeLessThanOrEqual(OUTLINE_MAX_PX + 1e-9);
        expect(px).toBeCloseTo(4.5, 6);
        expect(outlineScreenPx(outlineWorldWidth(d, fov, h, 100), d, fov, h)).toBeLessThanOrEqual(6 + 1e-9);
        expect(outlineScreenPx(outlineWorldWidth(d, fov, h, 0.01), d, fov, h)).toBeGreaterThanOrEqual(3 - 1e-9);
      }),
      RUNS,
    );
  });

  it("is near-black and fully opaque with no fog lift, in one instanced draw", () => {
    expect(OUTLINE_MATERIAL_PARAMS).toMatchObject({ opacity: 1, fog: false, toneMapped: false });
    const calls = (v: typeof cursed) => drawGroups(v, () => 1).filter((g) => g.name === "citizen-outline").map((g) => g.calls);
    expect(calls(cursed)).toEqual([1]);
    expect(calls(cozy)).toEqual([1]);
  });
});

// ---- Director_Mode: the orb shot --------------------------------------------------------------------------------------------------

describe("Director_Mode orb shot", () => {
  const start: Pose = { position: [10, 8, 10], target: [0, 0, 0] };
  const withOrb = { ...cursed, finished: false } as typeof cursed;
  const fit = 60;

  it("sits after the sick houses, lasts 6 s, and makes the whole tour 28 s", () => {
    const shots = directorShots(withOrb, fit);
    expect(shots.map((s) => s.kind)).toEqual(["wide", "castle", "sick", "orb", "freed", "finale"]);
    expect([...SHOT_ORDER]).toEqual(["wide", "castle", "sick", "orb", "freed", "finale"]);
    expect(SHOT_MS.orb).toBe(6000);
    expect(shots.find((s) => s.kind === "orb")!.durationMs).toBe(6000);
    expect(directorTotalMs(shots)).toBe(28_000);
    expect(shots.find((s) => s.kind === "orb")!.live).toBe(true);
    expect(orbShotStartMs(shots)).toBe(4500 + 4000 + 4500);
  });

  it("is skipped in the Cozy view (the orb is not drawn) and when finished (it is parked): the other five shots play as before", () => {
    for (const v of [cozy, { ...cursed, finished: true } as typeof cursed]) {
      const shots = directorShots(v, fit);
      expect(shots.map((s) => s.kind)).toEqual(["wide", "castle", "sick", "freed", "finale"]);
      expect(directorTotalMs(shots)).toBe(22_000);
      expect(orbShotStartMs(shots)).toBeNull();
    }
  });

  it("follows the orb: behind it and a little above it, at least the orb's keep-out radius away, looking at its target", () => {
    const r = orbKeepOutRadius(REFERENCE_FOV);
    expect(orbFollowDistance(r)).toBeGreaterThan(r);
    expect(orbFollowDistance(0)).toBe(ORB_FOLLOW_MIN);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.double({ min: -20, max: 20, noNaN: true }), fc.double({ min: 1, max: 6, noNaN: true }), fc.double({ min: -20, max: 20, noNaN: true }), fc.double({ min: -20, max: 20, noNaN: true }), fc.double({ min: -20, max: 20, noNaN: true })), { minLength: 5, maxLength: 80 }),
        (path) => {
          const h = newFollowHeading(0, -1);
          const pose: Pose = { position: [0, 0, 0], target: [0, 0, 0] };
          for (const [ox, oy, oz, tx, tz] of path) {
            const orb: Vec3 = [ox, oy, oz];
            const target: Vec3 = [tx, 0.3, tz];
            stepFollowHeading(h, orb, target, 16);
            expect(Math.hypot(h.x, h.z)).toBeCloseTo(1, 6);
            orbFollowPose(orb, target, h, r, pose);
            const d = Math.hypot(pose.position[0] - ox, pose.position[1] - oy, pose.position[2] - oz);
            expect(d).toBeGreaterThanOrEqual(r);
            expect(d).toBeCloseTo(orbFollowDistance(r), 6);
            expect(pose.position[1]).toBeGreaterThan(oy);
            expect(pose.target).toEqual(target);
            // Behind the orb along the heading.
            expect((pose.position[0] - ox) * h.x + (pose.position[2] - oz) * h.z).toBeLessThan(0);
          }
        },
      ),
      RUNS,
    );
  });

  it("settles behind the orb relative to its target: the orb is between the camera and the Citizen", () => {
    const r = orbKeepOutRadius(REFERENCE_FOV);
    const h = newFollowHeading(1, 0); // starts on the wrong side
    const orb: Vec3 = [4, 2.5, 3];
    const target: Vec3 = [9, 0.3, 3]; // east of the orb
    for (let t = 0; t < 4000; t += 16) stepFollowHeading(h, orb, target, 16);
    const pose = orbFollowPose(orb, target, h, r, { position: [0, 0, 0], target: [0, 0, 0] });
    // Camera west of the orb, the target east of it, on the same line.
    expect(pose.position[0]).toBeLessThan(orb[0]);
    expect(Math.abs(pose.position[2] - orb[2])).toBeLessThan(0.05);
    // Above the target the heading is kept (the camera does not swing around while the orb stares).
    const keep = { ...h };
    stepFollowHeading(h, [9, 2.5, 3.1], target, 16);
    expect(h).toEqual(keep);
  });

  it("turns smoothly: no jump in the camera position between frames while the orb flies around its target", () => {
    const r = orbKeepOutRadius(REFERENCE_FOV);
    const h = newFollowHeading(0, -1);
    const pose: Pose = { position: [0, 0, 0], target: [0, 0, 0] };
    let last: Vec3 | null = null;
    let worst = 0;
    for (let t = 0; t < 6000; t += 16) {
      const a = (t / 6000) * Math.PI * 1.5;
      const orb: Vec3 = [Math.cos(a) * 6, 2.5, Math.sin(a) * 6];
      stepFollowHeading(h, orb, [0, 0.3, 0], 16);
      orbFollowPose(orb, [0, 0.3, 0], h, r, pose);
      if (last) worst = Math.max(worst, Math.hypot(pose.position[0] - last[0], pose.position[1] - last[1], pose.position[2] - last[2]));
      last = [...pose.position];
    }
    // The orb itself moves about 0.3 u per frame here; the camera moves about as much, never in a jump.
    expect(worst).toBeLessThan(0.6);
  });

  it("the camera guard keeps it out of the orb's keep-out sphere during the glide, too (pure guard, as the scene runs it)", () => {
    const shots = directorShots(withOrb, fit);
    const r = orbKeepOutRadius(REFERENCE_FOV);
    const orb: Vec3 = [2, 3, 1];
    const target: Vec3 = [6, 0.3, 1];
    const h = newFollowHeading(1, 0);
    for (let i = 0; i < 300; i++) stepFollowHeading(h, orb, target, 16);
    const live = orbFollowPose(orb, target, h, r, { position: [0, 0, 0], target: [0, 0, 0] });
    const at = orbShotStartMs(shots)!;
    const keep = orbKeepOutAt(orb[0], orb[1], orb[2], r);
    for (let t = at; t < at + SHOT_MS.orb; t += 100) {
      const f = directorFrame(shots, start, t, false, live);
      expect(f.index).toBe(3);
      const p = guardCamera(f.pose.position, [], keep);
      expect(Math.hypot(p[0] - orb[0], p[1] - orb[1], p[2] - orb[2])).toBeGreaterThanOrEqual(r - 1e-6);
    }
    // After the glide the shot IS the live pose.
    const held = directorFrame(shots, start, at + MOVE_MS + 100, false, live);
    expect(held.pose.position).toEqual(live.position);
    expect(held.pose.target).toEqual(live.target);
    // And the shot after it starts from where the orb shot ended.
    const next = directorFrame(shots, start, at + SHOT_MS.orb, false, live);
    expect(next.index).toBe(4);
    expect(next.pose.position).toEqual(live.position);
  });

  it("cuts under reduced motion: no glide, one still pose", () => {
    const shots = directorShots(withOrb, fit);
    const at = orbShotStartMs(shots)!;
    const live: Pose = { position: [1, 2, 3], target: [4, 0.3, 5] };
    for (const t of [at, at + 700, at + MOVE_MS, at + 5900]) expect(directorFrame(shots, start, t, true, live).pose).toEqual(live);
    expect(directorFrame(shots, start, at, true, null).pose).toEqual(shots[3]!.pose);
  });
});

describe("the orb shot's per-frame rig", () => {
  afterEach(() => {
    resetOrbWatch();
    resetOrbCommands(orbCommands);
  });
  const shots = directorShots({ ...cursed, finished: false } as typeof cursed, 60);
  const startAt = orbShotStartMs(shots)!;
  const r = orbKeepOutRadius(REFERENCE_FOV);

  it("asks an idle orb for a stare shortly before the shot, and leaves one that is staring alone", () => {
    resetOrbWatch();
    setOrbSubject(ACT_ROAM, 3, 0, 3);
    const rig = newOrbShotRig();
    resetOrbShot(rig, 20, 20);
    expect(orbCommands.stareNow).toBe(false);
    orbShotPose(rig, startAt, startAt - ORB_SHOT_LEAD_MS - 100, 16, false, 0, r);
    expect(orbCommands.stareNow).toBe(false);
    orbShotPose(rig, startAt, startAt - ORB_SHOT_LEAD_MS, 16, false, 0, r);
    expect(orbCommands.stareNow).toBe(true);
    // Already staring: nothing is asked.
    resetOrbCommands(orbCommands);
    setOrbSubject(ACT_STARE, 3, 0.3, 3);
    const rig2 = newOrbShotRig();
    resetOrbShot(rig2, 20, 20);
    orbShotPose(rig2, startAt, startAt, 16, false, 0, r);
    expect(orbCommands.stareNow).toBe(false);
    // No orb shot in the list (Cozy, finished): no pose, no request.
    expect(orbShotPose(newOrbShotRig(), null, 99999, 16, false, 0, r)).toBeNull();
  });

  it("follows the live orb and its target, and never puts the camera inside the keep-out radius", () => {
    resetOrbWatch();
    const rig = newOrbShotRig();
    resetOrbShot(rig, 20, 20);
    let min = Infinity;
    for (let t = startAt - MOVE_MS; t < startAt + SHOT_MS.orb; t += 16) {
      const a = (t - startAt) / 1000;
      setOrbPosition(Math.cos(a) * 5, 2.5, Math.sin(a) * 5);
      setOrbSubject(ACT_STARE, 0, 0.3, 0);
      const live = orbShotPose(rig, startAt, t, 16, false, t, r);
      if (!live) continue;
      min = Math.min(min, Math.hypot(live.position[0] - Math.cos(a) * 5, live.position[1] - 2.5, live.position[2] - Math.sin(a) * 5));
      expect(live.target).toEqual([0, 0.3, 0]);
    }
    expect(min).toBeGreaterThanOrEqual(r);
  });

  it("reduced motion: still until the orb stares (or ORB_SHOT_CUT_MS), then one frozen pose", () => {
    resetOrbWatch();
    endStare();
    const rig = newOrbShotRig();
    resetOrbShot(rig, 20, 20);
    setOrbPosition(2, 2.5, 2);
    setOrbSubject(ACT_ROAM, 8, 0.3, 2);
    expect(orbShotPose(rig, startAt, startAt - 1, 16, true, 0, r)).toBeNull();
    expect(orbShotPose(rig, startAt, startAt + 500, 16, true, 500, r)).toBeNull();
    startStare("a.ts", 400, 2500);
    const frozen = orbShotPose(rig, startAt, startAt + 600, 16, true, 600, r)!;
    expect(frozen).not.toBeNull();
    const copy = JSON.parse(JSON.stringify(frozen)) as Pose;
    setOrbPosition(9, 2.5, 9);
    expect(orbShotPose(rig, startAt, startAt + 3000, 16, true, 3000, r)).toEqual(copy);
    // Without a stare it cuts after ORB_SHOT_CUT_MS.
    endStare();
    const rig2 = newOrbShotRig();
    resetOrbShot(rig2, 20, 20);
    expect(orbShotPose(rig2, startAt, startAt + ORB_SHOT_CUT_MS - 1, 16, true, 0, r)).toBeNull();
    expect(orbShotPose(rig2, startAt, startAt + ORB_SHOT_CUT_MS, 16, true, 0, r)).not.toBeNull();
  });
});

// ---- Draw calls with all the extras ------------------------------------------------------------------------------------------------

describe("draw-call budget with the extras", () => {
  function kitParts(): (model: number) => number {
    const buf = readFileSync(join(__dirname, "..", "..", "public", "models", "kit.glb"));
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as { scenes: { nodes: number[] }[]; nodes: { mesh?: number; children?: number[] }[]; meshes: { primitives: unknown[] }[] };
    const count = (n: number): number => (gltf.nodes[n]!.mesh === undefined ? 0 : gltf.meshes[gltf.nodes[n]!.mesh!]!.primitives.length) + (gltf.nodes[n]!.children ?? []).reduce((s, c) => s + count(c), 0);
    return (model) => (gltf.scenes[model] ? gltf.scenes[model]!.nodes.reduce((s, n) => s + count(n), 0) : 1);
  }

  it("a 250-file village with sick windows, graves, a headstone and every extra stays at 200 draw calls or fewer on High", () => {
    const base = village(250);
    const secrets = [...base.secretFindings, ...["src/api/f0.ts", "src/api/f1.ts"].map((path) => ({ path, line: 4, pattern: "api-key" }))];
    const extra = village(255).files.slice(250);
    const before = applyPromptSignal(deriveWorldState({ ...base, files: [...base.files, ...extra], secretFindings: secrets }, null, { nowMs: 0 }).world, { nowMs: 1 }).world;
    const after = deriveWorldState({ ...base, secretFindings: secrets }, before, { nowMs: 9000 }).world;
    const view = cursedView(after, "p");
    const parts = kitParts();
    const b = drawCallBudget(view, "high", parts);
    const calls = (name: string) => b.groups.filter((g) => g.name === name).reduce((n, g) => n + g.calls, 0);
    // Each new thing is at most one draw, and the mist, the rising ghosts and the bursts add none.
    expect(calls("window-eyes")).toBe(1);
    expect(calls("ghosts")).toBe(1);
    expect(calls("ground-fog")).toBe(1);
    expect(calls("bats")).toBe(1);
    expect(calls("fence-crows")).toBe(1);
    expect(b.total).toBeLessThanOrEqual(200);
    // The standard village: the eyes are the one new draw over the 23.26 count.
    const standard = drawCallBudget(cursed, "high", parts);
    expect(standard.total).toBeLessThanOrEqual(200);
    for (const tier of ["medium", "low", "off"] as const) expect(drawCallBudget(view, tier, parts).total).toBeLessThan(b.total);
    // Reported by the task: the totals.
    console.log(`draw calls, 250 files on High: standard cursed ${standard.total} (main ${standard.main}, shadow ${standard.shadow}, normal ${standard.normal}, post ${standard.post}); with graves and a headstone ${b.total}`);
  });
});

void [FOG_PUFFS];
