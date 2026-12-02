// Task 23.26: death and revival of a file, readable tombstones, secret graves. Pure parts of the web layer.
// **Validates: Requirements 11.3, 11.4, 18.1, 24.4, 24.5, 24.8**
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { secretGraveCardLines } from "@core/details";
import { findSecrets } from "@core/secrets";
import type { Snapshot, WorldState } from "@core/types";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import {
  ATLAS,
  ATLAS_MAX_CELLS,
  DEATH,
  REVIVAL,
  SEAT_ALPHA,
  atlasKey,
  deathSequence,
  detectDeaths,
  detectRevivals,
  fitEngraving,
  graveSpots,
  HOUSE_RISE_DEPTH,
  houseRiseAmount,
  layoutAtlas,
  newDeathPose,
  newRevivalPose,
  revivalSequence,
  seatedGhostAlpha,
  tombSpots,
} from "../../src/web/scene/death";
import { GHOST_CAP, acquireGhost, newGhostPool, packGhosts, releaseGhost, setGhost } from "../../src/web/scene/ghostPool";
import { newStonePose, stonePose } from "../../src/web/scene/Graveyard";
import { applySettle, newSettleWork } from "../../src/web/scene/Houses";
import { formatDeathTime } from "../../src/web/ui/GraveCards";
import { CANDLE_SPOTS, GRAVE_STONE_SCALE, STONE, TOMB_SCALE, candleGeometry, stoneGeometry } from "../../src/web/scene/graveGeometry";

// ---- A real world with a death and a revival ------------------------------------------------------------------------
const snap = (paths: string[], secrets: Snapshot["secretFindings"] = []): Snapshot => ({
  projectName: "p",
  files: paths.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: secrets,
});
const ALL = ["src/a.ts", "src/b.ts", "src/rain.ts"];
const cursed = (w: WorldState): WorldState => applyPromptSignal(w, { nowMs: 1 }).world;
const w0 = cursed(deriveWorldState(snap(ALL, [{ path: "src/a.ts", line: 3, pattern: "api-key" }]), null, { nowMs: 0 }).world);
const w1 = deriveWorldState(snap(["src/a.ts", "src/b.ts"], [{ path: "src/a.ts", line: 3, pattern: "api-key" }]), w0, { nowMs: 5000 }).world;
const w2 = deriveWorldState(snap(ALL, [{ path: "src/a.ts", line: 3, pattern: "api-key" }]), w1, { nowMs: 9000 }).world;
const v0 = cursedView(w0, "p");
const v1 = cursedView(w1, "p");
const v2 = cursedView(w2, "p");

describe("death sequence timing", () => {
  const at = (t: number, reduced = false) => ({ ...deathSequence(t, reduced) });

  it("starts with everything still standing, and the bell is set for the start", () => {
    expect(at(0)).toEqual({ ghostY: 0, ghostAlpha: 0, houseSink: 0, stoneRise: 0, candlesOn: 0, bellAt: 0 });
  });

  it("the ghost rises about 1.5 house heights and fades out over about 2 s", () => {
    expect(DEATH.ghostRise).toBe(1.5);
    expect(DEATH.ghostMs).toBe(2000);
    const mid = at(300);
    expect(mid.ghostAlpha).toBeGreaterThan(0.5);
    expect(at(1000).ghostAlpha).toBeLessThan(mid.ghostAlpha);
    expect(at(1000).ghostAlpha).toBeGreaterThan(0);
    expect(at(2000)).toMatchObject({ ghostY: 1.5, ghostAlpha: 0 });
    expect(at(3000).ghostAlpha).toBe(0);
  });

  it("the house sinks over 2 s with an ease-in (slow first), the stone rises after it, fully up by 3.5 s, candles lit when it is up", () => {
    expect(at(1000).houseSink).toBeCloseTo(0.25);
    expect(at(2000).houseSink).toBe(1);
    expect(at(2100).stoneRise).toBe(0);
    expect(at(DEATH.riseStartMs).stoneRise).toBe(0);
    expect(at(2800).stoneRise).toBeGreaterThan(0.5);
    expect(at(3300).stoneRise).toBe(1);
    expect(at(3500).stoneRise).toBe(1);
    expect(DEATH.totalMs).toBeLessThanOrEqual(3500);
    expect(at(3299).candlesOn).toBe(0);
    expect(at(3300).candlesOn).toBe(1);
    expect(at(3500).candlesOn).toBe(1);
    // The stone never starts before the house has sunk.
    expect(DEATH.riseStartMs).toBeGreaterThanOrEqual(DEATH.sinkMs);
  });

  it("moves monotonically: the ghost rises, the house sinks, the stone rises, the candles stay lit", () => {
    let prev = at(0);
    for (let t = 10; t <= 4000; t += 10) {
      const now = at(t);
      expect(now.ghostY).toBeGreaterThanOrEqual(prev.ghostY);
      expect(now.houseSink).toBeGreaterThanOrEqual(prev.houseSink);
      expect(now.stoneRise).toBeGreaterThanOrEqual(prev.stoneRise);
      expect(now.candlesOn).toBeGreaterThanOrEqual(prev.candlesOn);
      prev = now;
    }
  });

  it("tolls the bell once, at the start, whatever the time", () => {
    for (const t of [0, 500, 3000, 99999]) expect(at(t).bellAt).toBe(0);
    expect(DEATH.bellAtMs).toBe(0);
  });

  it("reduced motion: the final state at once (no ghost, house gone, stone up, candles lit), no rising or sinking at any time", () => {
    const end = { ghostY: 0, ghostAlpha: 0, houseSink: 1, stoneRise: 1, candlesOn: 1, bellAt: 0 };
    for (const t of [-5, 0, 1, 700, 2500, 9000]) expect(at(t, true)).toEqual(end);
  });

  it("writes into the pose it is given and ignores a bad time", () => {
    const out = newDeathPose();
    expect(deathSequence(NaN, false, out)).toBe(out);
    expect(out.stoneRise).toBe(0);
    expect(deathSequence(-100, false).houseSink).toBe(0);
  });
});

describe("revival sequence timing", () => {
  const at = (t: number, reduced = false) => ({ ...revivalSequence(t, reduced) });

  it("the stone sinks first, the ghost comes down into the house while the house rises back", () => {
    expect(at(0)).toEqual({ ghostY: 1.5, ghostAlpha: 0, houseRise: 0, stoneSink: 0 });
    expect(at(500).stoneSink).toBeCloseTo(0.25);
    expect(at(REVIVAL.stoneSinkMs).stoneSink).toBe(1);
    expect(at(500).houseRise).toBe(0);
    expect(at(1500).houseRise).toBeGreaterThan(0.5);
    expect(at(REVIVAL.totalMs).houseRise).toBe(1);
    expect(at(1000).ghostY).toBeLessThan(at(200).ghostY);
    expect(at(1000).ghostAlpha).toBeGreaterThan(0.3);
    expect(at(2000)).toMatchObject({ ghostY: 0, ghostAlpha: 0 });
    // The house rises while the ghost is still coming down: the same ~2 s as the death.
    expect(REVIVAL.ghostMs).toBe(2000);
    expect(REVIVAL.houseMs).toBe(2000);
  });

  it("moves monotonically: the ghost descends, the house rises, the stone sinks", () => {
    let prev = at(0);
    for (let t = 10; t <= 3000; t += 10) {
      const now = at(t);
      expect(now.ghostY).toBeLessThanOrEqual(prev.ghostY);
      expect(now.houseRise).toBeGreaterThanOrEqual(prev.houseRise);
      expect(now.stoneSink).toBeGreaterThanOrEqual(prev.stoneSink);
      prev = now;
    }
  });

  it("reduced motion: the house stands, the stone is gone, no ghost, at once", () => {
    for (const t of [0, 400, 5000]) expect(at(t, true)).toEqual({ ghostY: 0, ghostAlpha: 0, houseRise: 1, stoneSink: 1 });
    expect(revivalSequence(1, true, newRevivalPose()).houseRise).toBe(1);
  });

  it("a revived house starts HOUSE_RISE_DEPTH below the ground and ends in place", () => {
    expect(houseRiseAmount(0)).toBe(0);
    expect(houseRiseAmount(REVIVAL.houseStartMs + REVIVAL.houseMs)).toBe(1);
    expect(HOUSE_RISE_DEPTH).toBeGreaterThan(1.3);
  });
});

describe("a stone in its sequence", () => {
  const pose = newStonePose();
  it("rests standing with its candles lit; rises after a death; sinks after a revival", () => {
    expect(stonePose(undefined, 123, false, pose)).toEqual({ rise: 1, candles: 1, active: false });
    expect(stonePose({ mode: 1, startMs: 1000 }, 1000, false, pose)).toEqual({ rise: 0, candles: 0, active: true });
    expect(stonePose({ mode: 1, startMs: 1000 }, 1000 + DEATH.totalMs, false, pose)).toEqual({ rise: 1, candles: 1, active: false });
    expect(stonePose({ mode: 2, startMs: 1000 }, 1000, false, pose)).toMatchObject({ rise: 1, candles: 1, active: true });
    expect(stonePose({ mode: 2, startMs: 1000 }, 1000 + REVIVAL.totalMs, false, pose)).toMatchObject({ rise: 0, candles: 0, active: false });
  });
  it("reduced motion: a dying stone stands at once with its candles, a leaving stone is already gone, nothing is active", () => {
    expect(stonePose({ mode: 1, startMs: 0 }, 0, true, pose)).toEqual({ rise: 1, candles: 1, active: false });
    expect(stonePose({ mode: 2, startMs: 0 }, 0, true, pose)).toEqual({ rise: 0, candles: 0, active: false });
  });
});

describe("who died and who came back", () => {
  it("the world really holds the death and the revival", () => {
    expect(w1.tombstones.map((t) => t.path)).toEqual(["src/rain.ts"]);
    expect(w2.tombstones).toEqual([]);
  });

  it("a new tombstone between two Cursed views is a death of the citizen the previous view had", () => {
    const deaths = detectDeaths(v0, v1);
    expect(deaths.map((d) => d.path)).toEqual(["src/rain.ts"]);
    expect(deaths[0]!.citizen?.path).toBe("src/rain.ts");
    expect(deaths[0]!.tombstone).toBe(v1.tombstones[0]);
    expect(detectDeaths(v1, v1)).toEqual([]);
  });

  it("nothing on the first view, a Preview switch or the JINX swap, and never in Cozy", () => {
    expect(detectDeaths(null, v1)).toEqual([]);
    expect(detectDeaths(v1, null)).toEqual([]);
    // Preview switch and JINX swap: one side is the Cozy view (which holds no tombstones).
    expect(detectDeaths(cozyView(w1, "p"), v1)).toEqual([]);
    expect(detectDeaths(v1, cozyView(w1, "p"))).toEqual([]);
    expect(detectDeaths(cozyView(w0, "p"), v1)).toEqual([]);
    // The Cozy view never produces one, even for two worlds that differ by a death.
    expect(detectDeaths(cozyView(w0, "p"), cozyView(w1, "p"))).toEqual([]);
    expect(cozyView(w1, "p").tombstones).toEqual([]);
    // A tombstone that was already there is not new.
    expect(detectDeaths(v1, cursedView({ ...w1, chronicle: [] }, "p"))).toEqual([]);
  });

  it("a tombstone that goes away because the path is back is a revival with the new citizen", () => {
    const back = detectRevivals(v1, v2);
    expect(back.map((r) => r.path)).toEqual(["src/rain.ts"]);
    expect(back[0]!.tombstone.path).toBe("src/rain.ts");
    expect(back[0]!.citizen.path).toBe("src/rain.ts");
    expect(detectRevivals(v2, v2)).toEqual([]);
  });

  it("no revival on the first view, a Preview switch or the JINX swap, in Cozy, or when the tombstone goes away with no citizen", () => {
    expect(detectRevivals(null, v2)).toEqual([]);
    expect(detectRevivals(cozyView(w1, "p"), v2)).toEqual([]);
    expect(detectRevivals(v1, cozyView(w2, "p"))).toEqual([]);
    expect(detectRevivals(cozyView(w1, "p"), cozyView(w2, "p"))).toEqual([]);
    expect(detectRevivals(v1, { ...v2, citizens: v2.citizens.filter((c) => c.path !== "src/rain.ts") })).toEqual([]);
  });

  it("stones stand at the dead house's tile in path order; secret graves in the yard of the citizens that hold a secret", () => {
    const tombs = tombSpots(v1.tombstones);
    expect(tombs.map((s) => s.path)).toEqual(["src/rain.ts"]);
    expect(tombs[0]!.yaw).toBeGreaterThanOrEqual(-0.15);
    expect(tombs[0]!.yaw).toBeLessThanOrEqual(0.15);
    expect(graveSpots(v1).map((s) => s.path)).toEqual(["src/a.ts"]);
    expect(graveSpots(cozyView(w1, "p"))).toEqual([]);
    const many = tombSpots([{ path: "z.ts", tile: { q: 1, r: 0 } }, { path: "a.ts", tile: { q: 2, r: 0 } }]);
    expect(many.map((s) => s.path)).toEqual(["a.ts", "z.ts"]);
  });
});

describe("the engraved-name atlas", () => {
  const paths = (n: number) => Array.from({ length: n }, (_, i) => `src/dir${i % 7}/file-${String(i).padStart(3, "0")}.ts`);
  const px = (r: { u0: number; v0: number; du: number; dv: number }, w: number, h: number) => ({ x0: r.u0 * w, x1: (r.u0 + r.du) * w, y0: r.v0 * h, y1: (r.v0 + r.dv) * h });

  it("is one page for all stones, with a rect per stone inside 0..1 and no two overlapping", () => {
    for (const n of [1, 3, 5, 9, 17, 40]) {
      const layout = layoutAtlas(paths(n));
      expect(layout.width).toBe(Math.min(n, ATLAS.maxCols) * ATLAS.cellW);
      expect(layout.height).toBe(Math.ceil(n / Math.min(n, ATLAS.maxCols)) * ATLAS.cellH);
      expect(layout.rects.size).toBe(n);
      const boxes = [...layout.rects.values()].map((r) => px(r, layout.width, layout.height));
      for (const r of layout.rects.values()) {
        expect(r.u0).toBeGreaterThanOrEqual(0);
        expect(r.v0).toBeGreaterThanOrEqual(-1e-9);
        expect(r.u0 + r.du).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.v0 + r.dv).toBeLessThanOrEqual(1 + 1e-9);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const overlap = a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6;
          expect(overlap).toBe(false);
        }
      }
    }
  });

  it("caps the page: beyond 40 stones the extra ones share a blank cell, and the page stays within 2048 x 1920", () => {
    const layout = layoutAtlas(paths(63));
    expect(layout.width).toBeLessThanOrEqual(2048);
    expect(layout.height).toBeLessThanOrEqual(1920);
    expect(layout.overflow).toBe(63 - (ATLAS_MAX_CELLS - 1));
    expect(layout.order).toHaveLength(ATLAS_MAX_CELLS - 1);
    expect(layout.blankCell).toBe(ATLAS_MAX_CELLS - 1);
    expect(layout.rects.size).toBe(63);
    const extra = paths(63).filter((p) => !layout.order.includes(p));
    expect(new Set(extra.map((p) => JSON.stringify(layout.rects.get(p)))).size).toBe(1);
    expect(layoutAtlas([]).width).toBe(0);
  });

  it("is rebuilt only when the set of stones changes: the key ignores order and repeats", () => {
    const a = paths(6);
    expect(atlasKey([...a].reverse())).toBe(atlasKey(a));
    expect(atlasKey([...a, a[0]!])).toBe(atlasKey(a));
    expect(atlasKey(a.slice(1))).not.toBe(atlasKey(a));
    expect(atlasKey([...a, "src/new.ts"])).not.toBe(atlasKey(a));
    expect(layoutAtlas([...a].reverse())).toEqual(layoutAtlas(a));
  });

  const measure = (text: string, size: number) => text.length * size * 0.55;
  it("fits a name by shrinking, and cuts a very long one with an ellipsis", () => {
    const width = ATLAS.cellW - 64;
    const short = fitEngraving("rain.ts", measure, width);
    expect(short).toEqual({ text: "rain.ts", px: 46 });
    const medium = fitEngraving("calendar.ts", measure, width);
    expect(medium.text).toBe("calendar.ts");
    expect(medium.px).toBeLessThan(46);
    expect(measure(medium.text, medium.px)).toBeLessThanOrEqual(width);
    const long = fitEngraving("an-extremely-long-component-name-for-a-file.test.tsx", measure, width);
    expect(long.text.endsWith("…")).toBe(true);
    expect(long.text.length).toBeLessThan(50);
    expect(long.px).toBe(24);
    expect(measure(long.text, long.px)).toBeLessThanOrEqual(width);
  });

  it("every name fits its cell, whatever it is (property)", () => {
    // Feature: haunted-chronicle, Property 23.26: an engraved name always fits the width or ends with an ellipsis
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 80 }), (name) => {
        const fit = fitEngraving(name, measure, ATLAS.cellW - 64);
        expect(measure(fit.text, fit.px)).toBeLessThanOrEqual(ATLAS.cellW - 64);
        if (fit.text !== name) expect(fit.text.endsWith("…")).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe("the faint ghost beside a stone", () => {
  it("comes now and then for a few seconds, never above its faint opacity, the same every time", () => {
    for (const seed of [1, 99, 123456, 7777777]) {
      let on = 0;
      let off = 0;
      let max = 0;
      for (let t = 0; t < 120_000; t += 250) {
        const a = seatedGhostAlpha(seed, t);
        expect(a).toBe(seatedGhostAlpha(seed, t));
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(SEAT_ALPHA);
        max = Math.max(max, a);
        if (a > 0) on++;
        else off++;
      }
      expect(on).toBeGreaterThan(0);
      expect(off).toBeGreaterThan(on * 2);
      expect(max).toBeGreaterThan(SEAT_ALPHA * 0.9);
      // A visit lasts a few seconds: 4 to 6.5 s of a 24 to 40 s round.
      expect(on * 0.25).toBeLessThan(120 * 0.35);
    }
  });
});

describe("the ghost pool", () => {
  it("hands out slots, keeps them apart, and gives them back", () => {
    const pool = newGhostPool(3);
    const a = acquireGhost(pool);
    const b = acquireGhost(pool);
    const c = acquireGhost(pool);
    expect(new Set([a, b, c]).size).toBe(3);
    expect(acquireGhost(pool)).toBe(-1);
    expect(pool.live).toBe(3);
    releaseGhost(b, pool);
    releaseGhost(b, pool);
    expect(pool.live).toBe(2);
    expect(acquireGhost(pool)).toBe(b);
    expect(GHOST_CAP).toBeGreaterThanOrEqual(32);
  });

  it("packs only the visible ghosts, turned toward the camera, in one run of matrices", () => {
    const pool = newGhostPool(4);
    const a = acquireGhost(pool);
    const b = acquireGhost(pool);
    const hidden = acquireGhost(pool);
    setGhost(a, 2, 0.5, 3, 1, 0.8, 0, pool);
    setGhost(b, -1, 1, 0, 0.5, 0.3, 1, pool);
    setGhost(hidden, 5, 5, 5, 1, 0, 0, pool);
    const m = new Float32Array(4 * 16);
    const alpha = new Float32Array(4);
    expect(packGhosts(pool, 2, 13, m, alpha)).toBe(2);
    // Camera straight +z of the first ghost: no turn, scale 1, at its place.
    expect([m[0], m[5], m[10], m[12], m[13], m[14], m[15]]).toEqual([1, 1, 1, 2, 0.5, 3, 1]);
    expect(Math.abs(m[2]!) + Math.abs(m[8]!)).toBe(0);
    expect(alpha[0]).toBeCloseTo(0.8);
    // The seated one is shorter than wide.
    expect(m[16 + 5]!).toBeLessThan(m[16]!);
    expect(alpha[1]).toBeCloseTo(0.3);
  });
});

describe("a house rising back (applySettle)", () => {
  it("lifts only the revived path from below the ground to its place, then rests every instance", () => {
    const written: number[][] = [];
    const mesh = {
      instanceMatrix: { needsUpdate: false },
      setMatrixAt(i: number, m: { elements: number[] }) {
        written[i] = [...m.elements];
      },
    };
    const work = newSettleWork();
    const place = (i: number, pose: { dy: number; scale: number }, w: ReturnType<typeof newSettleWork>) => {
      w.p.set(i, pose.dy, 0);
      w.q.identity();
      w.s.setScalar(pose.scale);
      w.m.compose(w.p, w.q, w.s);
    };
    const rises = new Map<string, number>([["b.ts", 1000]]);
    const spec = { starts: new Map<string, number>(), rises, owners: [{ districtId: "d", seed: 1, path: "a.ts" }, { districtId: "d", seed: 2, path: "b.ts" }] };
    applySettle(mesh as never, spec, 1000, work, place);
    expect(written[0]).toBeUndefined();
    expect(written[1]![13]).toBeCloseTo(-HOUSE_RISE_DEPTH);
    applySettle(mesh as never, spec, 1000 + REVIVAL.houseStartMs + REVIVAL.houseMs, work, place);
    expect(written[1]![13]).toBeCloseTo(0);
    // Still displaced on the last frame computed? No: it stands, so the next frame (rises cleared) does nothing.
    rises.clear();
    mesh.instanceMatrix.needsUpdate = false;
    applySettle(mesh as never, spec, 9999, work, place);
    expect(mesh.instanceMatrix.needsUpdate).toBe(false);
  });
});

describe("the shapes", () => {
  it("the stone is a rounded-top slab on a mound with cell uv inside 0..1, headstones about 1.3 high and graves smaller", () => {
    const g = stoneGeometry();
    const uv = g.getAttribute("uv");
    expect(uv.count).toBe(g.getAttribute("position").count);
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(-1e-6);
      expect(uv.getX(i)).toBeLessThanOrEqual(1 + 1e-6);
      expect(uv.getY(i)).toBeGreaterThanOrEqual(-1e-6);
      expect(uv.getY(i)).toBeLessThanOrEqual(1 + 1e-6);
    }
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(STONE.h, 1);
    expect(g.boundingBox!.min.y).toBeGreaterThanOrEqual(-0.05);
    expect(STONE.h * TOMB_SCALE).toBeGreaterThan(1.2);
    expect(STONE.h * GRAVE_STONE_SCALE).toBeLessThan(STONE.h * TOMB_SCALE);
  });

  it("a candle is wax with a flame on top: vertex colours, only the flame flagged, the flame far above the bloom threshold", () => {
    const g = candleGeometry();
    const color = g.getAttribute("color");
    const flag = g.getAttribute("isFlame");
    let wax = 0;
    let flame = 0;
    let brightest = 0;
    for (let i = 0; i < flag.count; i++) {
      if (flag.getX(i) === 1) {
        flame++;
        brightest = Math.max(brightest, color.getX(i));
      } else {
        wax++;
        expect(color.getX(i)).toBeLessThan(0.85);
      }
    }
    expect(wax).toBeGreaterThan(0);
    expect(flame).toBeGreaterThan(0);
    expect(brightest).toBeGreaterThan(3);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 5);
    expect(CANDLE_SPOTS).toHaveLength(2);
  });
});

describe("the death time on the card", () => {
  it("is local time: today, yesterday, or the date", () => {
    const now = new Date(2025, 2, 10, 15, 30).getTime();
    expect(formatDeathTime(new Date(2025, 2, 10, 9, 5).getTime(), now)).toMatch(/^today at /);
    expect(formatDeathTime(new Date(2025, 2, 9, 23, 59).getTime(), now)).toMatch(/^yesterday at /);
    expect(formatDeathTime(new Date(2025, 1, 1, 8, 0).getTime(), now)).toMatch(/^on .* at /);
    expect(formatDeathTime(NaN, now)).toBe("at an unknown time");
  });
});

describe("secret grave card text", () => {
  it("names the file and the lines the scanner found and never the value (property)", () => {
    // Feature: haunted-chronicle, Property 23.26: a secret grave's card names the file and lines and never the value
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{16,32}$/), fc.stringMatching(/^[a-z]{1,8}(\/[a-z]{1,8}){0,3}\.ts$/), fc.integer({ min: 0, max: 9 }), (value, path, pad) => {
        const content = [...Array.from({ length: pad }, () => "const x = 1;"), `const authToken = "${value}";`].join("\n");
        const found = findSecrets(path, content);
        expect(found).toEqual([{ path, line: pad + 1, pattern: "token-assignment" }]);
        const text = secretGraveCardLines(path, found.map((f) => f.line)).join("\n");
        expect(text).toBe(`A secret lies buried here\n${path}, line ${pad + 1}`);
        expect(text).not.toContain(value);
        expect(text).not.toContain("token-assignment");
      }),
      { numRuns: 120 },
    );
  });
});

describe("views used here", () => {
  it("the Cursed view holds the stones and graves, the Cozy view none", () => {
    const cz: VillageViewModel = cozyView(w1, "p");
    expect(cz.tombstones).toEqual([]);
    expect(cz.citizens.every((c) => !c.gravestone)).toBe(true);
    expect(v1.tombstones).toHaveLength(1);
  });
});
