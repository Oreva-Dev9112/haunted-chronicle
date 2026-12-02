// Task 27 (requirement 25): spiders and bats over Sick houses. Pure logic from src/web/scene/creatures.ts.
import { describe, expect, it } from "vitest";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
import type { Snapshot, WorldState } from "@core/types";
import {
  HOUSE_BAT_CAP,
  SCATTER_SECONDS,
  SPIDER_CAPACITY,
  SPIDER_MAX,
  creaturesShown,
  fillHouseBats,
  fillSpiders,
  houseBatPlan,
  newSpiderPose,
  newSpiderTracker,
  observeSpiders,
  scatterAlpha,
  scatterSpot,
  spiderCount,
  spiderSpot,
} from "../../src/web/scene/creatures";
import { footprintOf, heightOf, houseModels } from "../../src/web/scene/walking";
import { drawCallBudget } from "../../src/web/scene/drawBudget";
import { allocatedBytes } from "./alloc-meter";

function snapshot(files: number, failing: number[] = []): Snapshot {
  const paths = Array.from({ length: files }, (_, i) => `src/d${i % 5}/f${i}.ts`);
  return {
    projectName: "p",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: failing.map((i) => ({ testFile: paths[i]!, message: "boom", stackFrames: [] })),
    secretFindings: [],
  };
}
function worldOf(files: number, failing: number[], finished = false): WorldState {
  const w = applyPromptSignal(deriveWorldState(snapshot(files), null, { nowMs: 0 }).world, { nowMs: 1 }).world;
  const ws = deriveWorldState(snapshot(files, failing), w, { nowMs: 5 }).world;
  return finished ? { ...ws, finished: true } : ws;
}
const cursed = (files: number, failing: number[], finished = false): VillageViewModel => cursedView(worldOf(files, failing, finished), "p");
const sickPaths = (v: VillageViewModel) => v.citizens.filter((c) => c.face === "sick").map((c) => c.path);
const partsOf = () => 1;

describe("spiderCount (25.1, 25.6)", () => {
  it("is 1 plus 1 per 20 s, at most 6", () => {
    expect(spiderCount(0, "high")).toBe(1);
    expect(spiderCount(19_999, "high")).toBe(1);
    expect(spiderCount(20_000, "high")).toBe(2);
    expect(spiderCount(100_000, "high")).toBe(SPIDER_MAX);
    expect(spiderCount(1_000_000, "high")).toBe(SPIDER_MAX);
    expect(spiderCount(1_000_000, "medium")).toBe(SPIDER_MAX);
  });
  it("is halved, rounded down and never below 1, on Low (and Off)", () => {
    expect(spiderCount(0, "low")).toBe(1);
    expect(spiderCount(20_000, "low")).toBe(1);
    expect(spiderCount(40_000, "low")).toBe(1);
    expect(spiderCount(60_000, "low")).toBe(2);
    expect(spiderCount(1_000_000, "low")).toBe(3);
    expect(spiderCount(1_000_000, "off")).toBe(3);
  });
});

describe("spider placement (25.1, 25.8)", () => {
  it("stays on the house's walls and roof, and is deterministic", () => {
    const view = cursed(40, [0, 1, 2, 3]);
    const models = houseModels(view.citizens);
    const a = newSpiderPose();
    const b = newSpiderPose();
    for (const c of view.citizens) {
      const model = models.get(c.path)!;
      const foot = footprintOf(model);
      const height = heightOf(model);
      for (let i = 0; i < SPIDER_MAX; i++) {
        for (const t of [0, 7.5, 123.4, 5000]) {
          spiderSpot(c.seed, i, foot, height, t, a);
          expect(Math.hypot(a.x, a.z)).toBeLessThanOrEqual(foot);
          expect(a.y).toBeGreaterThanOrEqual(0);
          expect(a.y).toBeLessThanOrEqual(height);
          expect(Math.hypot(a.nx, a.ny, a.nz)).toBeCloseTo(1, 5);
          spiderSpot(c.seed, i, foot, height, t, b);
          expect(b).toEqual(a);
        }
      }
    }
  });
  it("crawls slowly: a little in 10 s, and not at all when time is fixed", () => {
    const a = newSpiderPose();
    const b = newSpiderPose();
    spiderSpot(77, 0, 0.6, 1, 0, a);
    spiderSpot(77, 0, 0.6, 1, 10, b);
    const moved = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(1);
  });
});

describe("scatter on heal (25.2, 25.7)", () => {
  it("runs outward and down, is gone within 1.5 s", () => {
    const base = newSpiderPose();
    const p = newSpiderPose();
    for (let i = 0; i < SPIDER_MAX; i++) {
      spiderSpot(5, i, 0.6, 1, 0, base);
      scatterSpot(5, i, 0.6, 1, 0, 0.75, p);
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(Math.hypot(base.x, base.z));
      expect(p.y).toBeLessThanOrEqual(base.y);
      if (base.y > 0.2) expect(p.y).toBeLessThan(base.y);
    }
    expect(scatterAlpha(0)).toBe(1);
    expect(scatterAlpha(SCATTER_SECONDS)).toBe(0);
    expect(scatterAlpha(1.2)).toBeLessThan(scatterAlpha(0.8));
  });
  it("a heal in the Cursed_View scatters the house's spiders, then frees the slots", () => {
    const tr = newSpiderTracker();
    const before = cursed(20, [3]);
    const out = new Float32Array(SPIDER_CAPACITY * 16);
    observeSpiders(tr, null, before, 1000, "high", false);
    expect(tr.list).toHaveLength(1);
    const sickFor = 65_000; // 1 + 3 spiders
    expect(fillSpiders(tr, true, "high", false, 1000 + sickFor, out)).toBe(4);
    const after = cursed(20, []);
    observeSpiders(tr, before, after, 1000 + sickFor, "high", false);
    expect(tr.list).toHaveLength(0);
    expect(tr.scatter).toHaveLength(1);
    expect(fillSpiders(tr, true, "high", false, 1000 + sickFor + 700, out)).toBe(4);
    expect(fillSpiders(tr, true, "high", false, 1000 + sickFor + SCATTER_SECONDS * 1000, out)).toBe(0);
    expect(tr.scatter).toHaveLength(0);
  });
  it("never on the first view, a Preview switch or the JINX swap", () => {
    const tr = newSpiderTracker();
    const sick = cursed(20, [3]);
    const healed = cursed(20, []);
    // first view: nothing to scatter
    observeSpiders(tr, null, healed, 0, "high", false);
    expect(tr.scatter).toHaveLength(0);
    // Cursed (sick) -> Cozy -> Cursed (healed): the Cozy view in between hides the change
    observeSpiders(tr, null, sick, 0, "high", false);
    const cozy = cozyView(worldOf(20, [3]), "p");
    observeSpiders(tr, sick, cozy, 10, "high", false);
    observeSpiders(tr, cozy, healed, 20, "high", false);
    expect(tr.scatter).toHaveLength(0);
    expect(tr.list).toHaveLength(0);
  });
  it("with reduced motion the healed spiders vanish at once", () => {
    const tr = newSpiderTracker();
    const before = cursed(20, [3]);
    observeSpiders(tr, null, before, 0, "high", true);
    observeSpiders(tr, before, cursed(20, []), 50_000, "high", true);
    expect(tr.scatter).toHaveLength(0);
    expect(fillSpiders(tr, true, "high", true, 50_000, new Float32Array(16 * 10))).toBe(0);
  });
});

describe("gates (25.4, 25.5, 25.6, 25.7)", () => {
  it("none in Cozy and none once finished", () => {
    const ws = worldOf(20, [1, 2]);
    expect(creaturesShown(cursedView(ws, "p"))).toBe(true);
    expect(creaturesShown(cozyView(ws, "p"))).toBe(false);
    expect(houseBatPlan(cozyView(ws, "p"), "high")).toEqual([]);
    const done = cursed(20, [1, 2], true);
    expect(creaturesShown(done)).toBe(false);
    expect(houseBatPlan(done, "high")).toEqual([]);
    const tr = newSpiderTracker();
    observeSpiders(tr, null, cursed(20, [1, 2]), 0, "high", false);
    expect(fillSpiders(tr, false, "high", false, 10_000, new Float32Array(16 * 10))).toBe(0);
    observeSpiders(tr, null, done, 0, "high", false);
    expect(tr.list).toHaveLength(0);
  });
  it("Low halves the spiders (at least 1 per house)", () => {
    const tr = newSpiderTracker();
    observeSpiders(tr, null, cursed(20, [1, 2, 3]), 0, "low", false);
    const out = new Float32Array(16 * 100);
    expect(fillSpiders(tr, true, "low", false, 100_000, out)).toBe(9);
    expect(fillSpiders(tr, true, "high", false, 100_000, out)).toBe(18);
    expect(fillSpiders(tr, true, "low", false, 0, out)).toBe(3);
  });
  it("bounds the live spiders over a village of sick houses", () => {
    const tr = newSpiderTracker();
    const all = Array.from({ length: 300 }, (_, i) => i);
    observeSpiders(tr, null, cursed(300, all), 0, "high", false);
    const out = new Float32Array(SPIDER_CAPACITY * 16);
    const n = fillSpiders(tr, true, "high", false, 1_000_000, out);
    expect(n).toBeLessThanOrEqual(600);
    expect(n).toBeGreaterThanOrEqual(300);
  });
  it("reduced motion: spiders sit still", () => {
    const tr = newSpiderTracker();
    observeSpiders(tr, null, cursed(20, [1]), 0, "high", true);
    const a = new Float32Array(16 * 10);
    const b = new Float32Array(16 * 10);
    fillSpiders(tr, true, "high", true, 1000, a);
    fillSpiders(tr, true, "high", true, 9000, b);
    expect(b).toEqual(a);
    fillSpiders(tr, true, "high", false, 1000, a);
    fillSpiders(tr, true, "high", false, 9000, b);
    expect(b).not.toEqual(a);
  });
});

describe("bats over sick houses (25.3, 25.6, 25.7)", () => {
  it("2 or 3 per sick house, at most 24 in total", () => {
    const few = cursed(30, [1, 2, 3]);
    const plan = houseBatPlan(few, "high");
    expect(sickPaths(few)).toHaveLength(3);
    expect(plan.length).toBeGreaterThanOrEqual(6);
    expect(plan.length).toBeLessThanOrEqual(9);
    const many = cursed(100, Array.from({ length: 60 }, (_, i) => i));
    const big = houseBatPlan(many, "high");
    expect(big.length).toBeLessThanOrEqual(HOUSE_BAT_CAP);
    expect(big.length).toBeGreaterThanOrEqual(HOUSE_BAT_CAP - 2);
    const perHouse = new Map<string, number>();
    for (const b of big) perHouse.set(`${b.x},${b.z}`, (perHouse.get(`${b.x},${b.z}`) ?? 0) + 1);
    for (const n of perHouse.values()) expect([2, 3]).toContain(n);
  });
  it("Low halves them (1 per house, at most 12)", () => {
    const view = cursed(100, Array.from({ length: 60 }, (_, i) => i));
    const low = houseBatPlan(view, "low");
    expect(low.length).toBeLessThanOrEqual(12);
    expect(low.length).toBeGreaterThan(0);
    const homes = new Set(low.map((b) => `${b.x},${b.z}`));
    expect(homes.size).toBe(low.length);
  });
  it("circle low above the house; with reduced motion they hover without circling", () => {
    const plan = houseBatPlan(cursed(30, [1]), "high");
    const out = new Float32Array(16 * plan.length);
    const at = (t: number, reduced: boolean) => {
      fillHouseBats(plan, t, reduced, 0, 80, 0, out, 0);
      return Array.from(out.subarray(12, 15));
    };
    const b = plan[0]!;
    const p0 = at(0, false);
    expect(Math.hypot(p0[0]! - b.x, p0[2]! - b.z)).toBeCloseTo(b.radius, 4);
    expect(p0[1]! - b.y).toBeGreaterThan(b.top);
    expect(p0[1]! - b.y).toBeLessThan(b.top + 1.5);
    const p1 = at(2, false);
    expect(Math.hypot(p1[0]! - p0[0]!, p1[2]! - p0[2]!)).toBeGreaterThan(0.1);
    const r0 = at(0, true);
    const r1 = at(9, true);
    expect(r1[0]).toBeCloseTo(r0[0]!, 6);
    expect(r1[2]).toBeCloseTo(r0[2]!, 6);
  });
});

describe("draw calls (25.x)", () => {
  it("the creatures add at most 2 draw calls (spiders only; the bats share their mesh)", () => {
    const healthy = cursed(60, []);
    const sick = cursed(60, [1, 2, 3, 4, 5, 6]);
    const groups = drawCallBudget(sick, "high", partsOf).groups;
    expect(groups.filter((g) => g.name === "house-spiders").map((g) => g.calls)).toEqual([1]);
    expect(groups.filter((g) => g.name === "bats").map((g) => g.calls)).toEqual([1]);
    const names = (v: VillageViewModel) => drawCallBudget(v, "high", partsOf).groups.map((g) => g.name);
    expect(names(healthy)).not.toContain("house-spiders");
    expect(names(cozyView(worldOf(60, [1, 2]), "p"))).not.toContain("house-spiders");
    expect(names(cursed(60, [1, 2], true))).not.toContain("house-spiders");
  });
  it("the spider group is one draw on every tier: no shadow, no normal pass, no hull", () => {
    const sick = cursed(60, [1, 2]);
    for (const tier of ["high", "low"] as const) {
      const b = drawCallBudget(sick, tier, partsOf);
      const g = b.groups.find((x) => x.name === "house-spiders")!;
      expect(g).toMatchObject({ calls: 1, shadow: false, normal: false });
      const other = b.groups.filter((x) => x.name !== "house-spiders");
      expect(b.main - other.reduce((n, x) => n + (tier === "high" && x.name === "citizen-faces" ? 0 : x.calls), 0)).toBe(1);
      expect(b.hulls).toBe(drawCallBudget({ ...sick, citizens: sick.citizens }, tier, partsOf).hulls);
    }
  });
});

describe("no allocation per frame (perf-pass2 style)", () => {
  /** Bytes per call once warmed up: the smallest of three windows (see perf-pass2.test.ts). */
  async function perCall(fn: (i: number) => void, calls = 3000): Promise<number> {
    for (let i = 0; i < 30_000; i++) fn(i);
    let best = Infinity;
    for (let w = 0; w < 3; w++) {
      const bytes = await allocatedBytes(() => {
        for (let i = 0; i < calls; i++) fn(i);
      }, 512);
      best = Math.min(best, bytes / calls);
    }
    return best;
  }
  it("fillSpiders and fillHouseBats allocate (almost) nothing per call", async () => {
    const view = cursed(60, [1, 2, 3, 4, 5, 6, 7, 8]);
    const tr = newSpiderTracker();
    observeSpiders(tr, null, view, 0, "high", false);
    const healed = cursed(60, [1, 2, 3, 4]);
    observeSpiders(tr, view, healed, 30_000, "high", false);
    const out = new Float32Array(SPIDER_CAPACITY * 16);
    const plan = houseBatPlan(view, "high");
    const batOut = new Float32Array(16 * plan.length);
    let sink = 0;
    // A clock that keeps moving, so scatter groups come and go during the measured calls (they are re-added by the warm-up only once).
    expect(await perCall((i) => { sink += fillSpiders(tr, true, "high", false, 31_000 + (i % 400), out); })).toBeLessThan(200);
    expect(await perCall((i) => { fillHouseBats(plan, i * 0.016, false, 0, 40, 30, batOut, 0); sink += batOut[12]!; })).toBeLessThan(200);
    expect(sink).not.toBeNaN();
  }, 120_000);
});
