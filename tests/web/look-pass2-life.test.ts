// Pass 2 (task 17.12): spooky and ambient life. Pure timing and placement checks.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { deriveWorldState } from "@core/world";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
import { deriveVillageDetails } from "@core/scenery";
import type { Snapshot } from "@core/types";
import { REFERENCE_POSITION, islandScale } from "../../src/web/scene/camera";
import { BAT_MIN_CAMERA_DISTANCE, BAT_RING_HEIGHT, BAT_RING_RADIUS, batOrbitPoint, keepAwayFrom, waterShimmer, WATER_SHIMMER_AMPLITUDE } from "../../src/web/scene/sceneMath";
import { buildHouseGroups } from "../../src/web/scene/Houses";
import { batCount } from "../../src/web/scene/Bats";
import {
  CROW_AWAY_MS,
  CROW_FLIGHT_HEIGHT,
  CROW_LAND_MS,
  CROW_SCARE_RADIUS,
  FENCE_TOP_Y,
  FLAG_AMPLITUDE,
  FIREFLIES_PER_ANCHOR,
  HIGH_BUDGET,
  INITIAL_CROW,
  PARTICLE_CAP,
  PUFFS_PER_CHIMNEY,
  SMOKE_LIFE_S,
  SMOKE_REST_S,
  SMOKE_RISE,
  SMOKE_SHARE,
  TREE_SWAY,
  WATER_RIPPLE_AMPLITUDE,
  WISPS_PER_HOUSE,
  WISP_ALPHA,
  WISP_LIFE_S,
  WISP_REST_S,
  WISP_RISE,
  ambientEffects,
  budgetTotal,
  chimneyEmitters,
  crowPerches,
  crowPose,
  crowState,
  fireflyAnchors,
  fireflyBlink,
  flagWave,
  particleBudget,
  particleSlots,
  slotLife,
  smokeFade,
  smokeState,
  treeSway,
  waterRipple,
  wispEmitters,
  wispFade,
  wispState,
  type CrowState,
} from "../../src/web/scene/lifeMath";
import { QUALITY_TIERS } from "../../src/web/state/quality";

function world(files: number, folders: number) {
  const snapshot: Snapshot = {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % folders}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  return deriveWorldState(snapshot, null, { nowMs: 0 }).world;
}
/** Cursed view of a 180-file village with district states set per index: dark, sick, freed. */
function cursed(files = 180, folders = 9): VillageViewModel {
  const v = cursedView(world(files, folders));
  return {
    ...v,
    districts: v.districts.map((d, i) =>
      i % 3 === 0 ? { ...d, dark: true, redGlow: false, decor: null } : i % 3 === 1 ? { ...d, dark: false, redGlow: true, decor: null } : { ...d, dark: false, redGlow: false, decor: "lantern" },
    ),
  };
}
const cozy = cozyView(world(180, 9));
const night = cursed();
const houses = (view: VillageViewModel) => {
  const seeds = new Map(view.citizens.map((c) => [c.path, c.seed]));
  return [...buildHouseGroups(view)].flatMap(([model, list]) => list.map((h) => ({ model, tile: h.tile, seed: seeds.get(h.path) ?? 0 })));
};
const borders = (view: VillageViewModel) => {
  const tileByPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
  return deriveVillageDetails(view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: d.citizenPaths.flatMap((p) => (tileByPath.has(p) ? [tileByPath.get(p)!] : [])) }))).borders;
};

describe("particle budgets", () => {
  it("scale by tier (medium about 60%, low about 30%, off minimal) and are zero with reduced motion", () => {
    const high = particleBudget("high", false);
    expect(high).toEqual(HIGH_BUDGET);
    expect(budgetTotal(particleBudget("medium", false)) / budgetTotal(high)).toBeCloseTo(0.6, 1);
    expect(budgetTotal(particleBudget("low", false)) / budgetTotal(high)).toBeCloseTo(0.3, 1);
    expect(budgetTotal(particleBudget("off", false))).toBeLessThan(budgetTotal(particleBudget("low", false)));
    for (const tier of QUALITY_TIERS) {
      expect(budgetTotal(particleBudget(tier, true))).toBe(0);
      expect(batCount(tier, true)).toBe(0);
    }
  });

  it("bound the live particle totals at 180 files on high", () => {
    const budget = particleBudget("high", false);
    const wisps = particleSlots(wispEmitters(night), WISPS_PER_HOUSE, budget.wisps, WISP_LIFE_S, WISP_REST_S).length;
    const smoke = Math.max(
      particleSlots(chimneyEmitters(houses(cozy), "day"), PUFFS_PER_CHIMNEY, budget.smoke, SMOKE_LIFE_S, SMOKE_REST_S).length,
      particleSlots(chimneyEmitters(houses(night), "night"), PUFFS_PER_CHIMNEY, budget.smoke, SMOKE_LIFE_S, SMOKE_REST_S).length,
    );
    const fireflies = particleSlots(fireflyAnchors(night), FIREFLIES_PER_ANCHOR, budget.fireflies, 1, [0, 0]).length;
    const crows = crowPerches(borders(night), budget.crows).length;
    expect(wisps).toBeLessThanOrEqual(budget.wisps);
    expect(smoke).toBeLessThanOrEqual(budget.smoke);
    expect(fireflies).toBeLessThanOrEqual(budget.fireflies);
    expect(crows).toBeLessThanOrEqual(budget.crows);
    expect(wisps + smoke + fireflies + crows + budget.bats).toBeLessThan(PARTICLE_CAP);
    expect(budgetTotal(budget)).toBeLessThan(PARTICLE_CAP);
    expect(wisps).toBeGreaterThan(0);
    expect(fireflies).toBeGreaterThan(0);
  });
});

describe("cursed-only effects", () => {
  it("wisps, bats, fence crows and fireflies are absent in cozy; smoke, flag, trees and water are in both", () => {
    expect(ambientEffects("day")).toMatchObject({ wisps: false, bats: false, crows: false, fireflies: false, smoke: true, flag: true, trees: true, water: true });
    expect(ambientEffects("night")).toMatchObject({ wisps: true, bats: true, crows: true, fireflies: true, smoke: true });
    expect(wispEmitters(cozy)).toEqual([]);
    expect(fireflyAnchors(cozy)).toEqual([]);
  });
});

describe("ghost wisps", () => {
  it("come only from dark or sick district houses, on a deterministic schedule", () => {
    const cursedIds = new Set(night.districts.filter((d) => d.dark || d.redGlow).map((d) => d.id));
    const expected = night.citizens.filter((c) => cursedIds.has(c.districtId)).length;
    expect(wispEmitters(night)).toHaveLength(expected);
    const a = particleSlots(wispEmitters(night), WISPS_PER_HOUSE, 50, WISP_LIFE_S, WISP_REST_S);
    expect(particleSlots(wispEmitters(night), WISPS_PER_HOUSE, 50, WISP_LIFE_S, WISP_REST_S)).toEqual(a);
    expect(a).toHaveLength(50);
  });

  it("rise from the house and fade in and out, never brighter than the cap", () => {
    const emitters = wispEmitters(night);
    const slots = particleSlots(emitters, WISPS_PER_HOUSE, 40, WISP_LIFE_S, WISP_REST_S);
    expect(wispFade(0)).toBe(0);
    expect(wispFade(1)).toBe(0);
    fc.assert(
      fc.property(fc.nat(slots.length - 1), fc.double({ min: 0, max: 600, noNaN: true }), (k, t) => {
        const slot = slots[k]!;
        const e = emitters[slot.emitter]!;
        const p = wispState(slot, e, t);
        expect(p.alpha).toBeGreaterThanOrEqual(0);
        expect(p.alpha).toBeLessThanOrEqual(WISP_ALPHA + 1e-9);
        expect(p.y).toBeGreaterThanOrEqual(e.y - 1e-9);
        expect(p.y).toBeLessThanOrEqual(e.y + WISP_RISE + 1e-9);
        if (slotLife(slot, t, WISP_LIFE_S) < 0) expect(p.alpha).toBe(0);
      }),
      { numRuns: 200 },
    );
  });
});

describe("chimney smoke", () => {
  it("uses a deterministic subset of chimney houses, more in cozy", () => {
    const day = chimneyEmitters(houses(cozy), "day");
    const dusk = chimneyEmitters(houses(cozy), "night");
    expect(day.length).toBeGreaterThan(dusk.length);
    expect(chimneyEmitters(houses(cozy), "day")).toEqual(day);
    expect(SMOKE_SHARE.day).toBeGreaterThan(SMOKE_SHARE.night);
  });

  it("rises and fades over its life", () => {
    const e = { x: 0, y: 1, z: 0, seed: 7 };
    const [slot] = particleSlots([e], 1, 1, SMOKE_LIFE_S, SMOKE_REST_S);
    expect(smokeFade(0)).toBe(0);
    expect(smokeFade(0.999)).toBeLessThan(0.01);
    let lastY = -Infinity;
    for (let u = 0; u < 1; u += 0.05) {
      const t = u * SMOKE_LIFE_S - slot!.offsetS + slot!.periodS * 10;
      const p = smokeState(slot!, e, t);
      expect(p.y).toBeGreaterThanOrEqual(lastY - 1e-9);
      expect(p.y).toBeLessThanOrEqual(e.y + SMOKE_RISE + 1e-9);
      lastY = p.y;
    }
  });
});

describe("bats around the castle", () => {
  it("stay in a small, high ring around the tower and away from the default camera", () => {
    for (const r of [5, 9, 15]) {
      const k = islandScale(r);
      const cam = REFERENCE_POSITION.map((n) => n * k) as [number, number, number];
      for (let i = 0; i < 12; i++)
        for (let t = 0; t < 120; t += 2.5) {
          const p = batOrbitPoint(i, 12, t, 0.5, r, k);
          const ring = Math.hypot(p[0], p[2]);
          expect(ring).toBeGreaterThanOrEqual(BAT_RING_RADIUS[0] - 1e-9);
          expect(ring).toBeLessThanOrEqual(BAT_RING_RADIUS[1] + 1e-9);
          expect(p[1]).toBeGreaterThanOrEqual(BAT_RING_HEIGHT[0] - 1e-9);
          expect(p[1]).toBeLessThanOrEqual(BAT_RING_HEIGHT[1] + 1e-9);
          const pushed = keepAwayFrom(p, cam);
          expect(Math.hypot(pushed[0] - cam[0], pushed[1] - cam[1], pushed[2] - cam[2])).toBeGreaterThanOrEqual(BAT_MIN_CAMERA_DISTANCE - 1e-6);
        }
    }
  });
});

describe("fence crows", () => {
  it("perch on the middle of fence pieces at the fence top", () => {
    const b = borders(night);
    const perches = crowPerches(b, 20);
    expect(perches.length).toBeGreaterThan(0);
    expect(perches.length).toBeLessThanOrEqual(20);
    for (const p of perches) expect(p.y).toBeCloseTo(FENCE_TOP_Y, 6);
    expect(crowPerches([], 20)).toEqual([]);
  });

  it("fly off when a citizen comes within the radius, then return and land after a while", () => {
    const perch = { x: 1, y: FENCE_TOP_Y, z: 2, heading: 0 };
    let s: Readonly<CrowState> = INITIAL_CROW;
    expect(crowPose(perch, s, 0, 0)).toMatchObject({ x: 1, y: FENCE_TOP_Y, z: 2, flight: 0 });
    s = crowState(s, CROW_SCARE_RADIUS + 1, 100);
    expect(s.mode).toBe("perched");
    s = crowState(s, CROW_SCARE_RADIUS * 0.5, 1000);
    expect(s).toEqual({ mode: "away", sinceMs: 1000 });
    expect(crowPose(perch, s, 4000, 0).y).toBeCloseTo(FENCE_TOP_Y + CROW_FLIGHT_HEIGHT, 6);
    // Stays away while the timer runs, and while a citizen is still near.
    expect(crowState(s, 10, 1000 + CROW_AWAY_MS - 1)).toBe(s);
    expect(crowState(s, 0.2, 1000 + CROW_AWAY_MS + 5)).toBe(s);
    const back = crowState(s, 10, 1000 + CROW_AWAY_MS + 10);
    expect(back).toEqual({ mode: "perched", sinceMs: 1000 + CROW_AWAY_MS + 10 });
    const landed = crowPose(perch, back, back.sinceMs + CROW_LAND_MS, 0);
    expect(landed).toMatchObject({ x: 1, y: FENCE_TOP_Y, z: 2, flight: 0 });
  });
});

describe("castle flag, trees and water", () => {
  it("flag wave is zero at the pole and bounded by its amplitude", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1e4, noNaN: true }), (u, t) => {
        expect(Math.abs(flagWave(0, t))).toBe(0);
        expect(Math.abs(flagWave(u, t))).toBeLessThanOrEqual(FLAG_AMPLITUDE * u + 1e-12);
      }),
      { numRuns: 100 },
    );
  });

  it("tree sway is zero at the trunk base and bounded at the crown", () => {
    fc.assert(
      fc.property(fc.double({ min: -2, max: 6, noNaN: true }), fc.double({ min: 0.3, max: 5, noNaN: true }), fc.double({ min: -50, max: 50, noNaN: true }), fc.double({ min: 0, max: 1e4, noNaN: true }), (y, h, phase, t) => {
        if (y <= 0) expect(Math.abs(treeSway(y, h, phase, t))).toBe(0);
        expect(Math.abs(treeSway(y, h, phase, t))).toBeLessThanOrEqual(TREE_SWAY * h + 1e-12);
      }),
      { numRuns: 100 },
    );
  });

  it("water ripples stay small, and shimmer plus ripple stays bounded", () => {
    const v = fc.double({ min: -100, max: 100, noNaN: true });
    fc.assert(
      fc.property(v, v, fc.double({ min: 0, max: 1e4, noNaN: true }), (x, z, t) => {
        expect(Math.abs(waterRipple(x, z, t))).toBeLessThanOrEqual(WATER_RIPPLE_AMPLITUDE + 1e-12);
        expect(Math.abs(waterShimmer(x, z, t) + waterRipple(x, z, t))).toBeLessThanOrEqual(WATER_SHIMMER_AMPLITUDE + WATER_RIPPLE_AMPLITUDE + 1e-9);
      }),
      { numRuns: 100 },
    );
  });
});

describe("fireflies", () => {
  it("live only in Freed Districts and blink between 0 and 1", () => {
    const freed = night.districts.filter((d) => d.decor !== null);
    expect(freed.length).toBeGreaterThan(0);
    const allDark = { ...night, districts: night.districts.map((d) => ({ ...d, decor: null })) };
    expect(fireflyAnchors(allDark)).toEqual([]);
    const freedCitizens = night.citizens.filter((c) => freed.some((d) => d.id === c.districtId)).length;
    expect(fireflyAnchors(night).length).toBeGreaterThanOrEqual(freedCitizens);
    let lit = 0;
    for (let t = 0; t < 20; t += 0.05) {
      const b = fireflyBlink(1.3, t);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      if (b > 0.5) lit++;
    }
    expect(lit).toBeGreaterThan(0);
  });
});
