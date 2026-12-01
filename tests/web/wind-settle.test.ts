// Task 23.14: one shared wind for smoke, wisps, the flag and trees; freed districts settle into place.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { VillageViewModel } from "@core/view";
import { GUST_SPEED, WIND_CEILING, WIND_DIR_X, WIND_DIR_Z, WIND_MIN, gust, windAt, windMood } from "../../src/web/scene/wind";
import { FLAG_AMPLITUDE, SMOKE_WIND, flagWave, flagYaw, particleSlots, smokeState, wispState, SMOKE_LIFE_S, SMOKE_REST_S, WISP_LIFE_S, WISP_REST_S } from "../../src/web/scene/lifeMath";
import {
  SETTLE_DROP,
  SETTLE_MS,
  SETTLE_SCALE_FROM,
  SETTLE_STAGGER_MS,
  SETTLE_TOTAL_MS,
  detectFreedDistricts,
  settleDelay,
  settleOffset,
} from "../../src/web/scene/transitions";

const time = fc.double({ min: 0, max: 1e7, noNaN: true });
const coord = fc.double({ min: -40, max: 40, noNaN: true });
const mood = fc.constantFrom("cozy" as const, "cursed" as const);

describe("shared wind", () => {
  it("is deterministic, blows one constant direction and stays in [WIND_MIN, ceiling]", () => {
    fc.assert(
      fc.property(time, coord, coord, mood, (t, x, z, m) => {
        const a = windAt(t, x, z, m);
        expect(windAt(t, x, z, m)).toEqual(a);
        expect(a.dirX).toBe(WIND_DIR_X);
        expect(a.dirZ).toBe(WIND_DIR_Z);
        expect(Math.hypot(a.dirX, a.dirZ)).toBeCloseTo(1, 12);
        expect(a.strength).toBeGreaterThanOrEqual(WIND_MIN - 1e-12);
        expect(a.strength).toBeLessThanOrEqual(WIND_CEILING[m] + 1e-12);
        expect(WIND_CEILING[m]).toBeLessThanOrEqual(1);
      }),
      { numRuns: 300 },
    );
  });

  it("gives every effect the same value at the same time and place", () => {
    const e = { x: 2.5, y: 1, z: -1, seed: 9 };
    const [slot] = particleSlots([e], 1, 1, SMOKE_LIFE_S, SMOKE_REST_S);
    const tS = slot!.periodS * 3 - slot!.offsetS + SMOKE_LIFE_S * 0.9;
    const w = windAt(tS * 1000, e.x, e.z, "cursed");
    const calm = { ...w, strength: 0 };
    const p = smokeState(slot!, e, tS, undefined, w);
    const q = smokeState(slot!, e, tS, undefined, calm);
    // The lean added by the wind points exactly along the shared direction.
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    expect(Math.hypot(dx, dz)).toBeGreaterThan(0);
    expect(dx * WIND_DIR_Z - dz * WIND_DIR_X).toBeCloseTo(0, 12);
    expect(dx).toBeGreaterThan(0);
    // The flag cloth (modelled along -z) points downwind.
    const yaw = flagYaw(w);
    expect(-Math.sin(yaw)).toBeCloseTo(WIND_DIR_X, 12);
    expect(-Math.cos(yaw)).toBeCloseTo(WIND_DIR_Z, 12);
    expect(windMood("night")).toBe("cursed");
    expect(windMood("day")).toBe("cozy");
  });

  it("gusts travel downwind across the island", () => {
    fc.assert(
      fc.property(time, coord, coord, fc.double({ min: 0.5, max: 20, noNaN: true }), mood, (t, x, z, d, m) => {
        const later = windAt(t + (d / GUST_SPEED) * 1000, x + d * WIND_DIR_X, z + d * WIND_DIR_Z, m).strength;
        expect(later).toBeCloseTo(windAt(t, x, z, m).strength, 6);
      }),
      { numRuns: 200 },
    );
    // At one moment, places along the wind differ (the gust front is somewhere).
    const along = [0, 3, 6, 9, 12].map((d) => windAt(40_000, d * WIND_DIR_X, d * WIND_DIR_Z, "cursed").strength);
    expect(new Set(along.map((s) => s.toFixed(4))).size).toBeGreaterThan(1);
  });

  it("is calmer in cozy than in cursed, with more frequent cursed gusts", () => {
    let cozy = 0;
    let cursed = 0;
    let cozyGusts = 0;
    let cursedGusts = 0;
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const t = i * 0.1;
      cozy += windAt(t * 1000, 0, 0, "cozy").strength;
      cursed += windAt(t * 1000, 0, 0, "cursed").strength;
      // Count gust onsets (upward crossings), not time spent in a gust.
      if (gust(t, "cozy") > 0.5 && gust(t - 0.1, "cozy") <= 0.5) cozyGusts++;
      if (gust(t, "cursed") > 0.5 && gust(t - 0.1, "cursed") <= 0.5) cursedGusts++;
    }
    expect(cozy / n).toBeLessThan(cursed / n);
    expect(cursedGusts).toBeGreaterThan(cozyGusts);
    expect(WIND_CEILING.cozy).toBeLessThan(WIND_CEILING.cursed);
  });

  it("is zero under reduced motion and never makes an effect stronger than its old full value", () => {
    fc.assert(
      fc.property(time, coord, coord, mood, fc.double({ min: 0, max: 1, noNaN: true }), (t, x, z, m, u) => {
        expect(windAt(t, x, z, m, true).strength).toBe(0);
        const w = windAt(t, x, z, m);
        expect(Math.abs(flagWave(u, t / 1000, w.strength))).toBeLessThanOrEqual(FLAG_AMPLITUDE * u + 1e-12);
      }),
      { numRuns: 200 },
    );
    expect(SMOKE_WIND).toBeLessThanOrEqual(0.22);
    const e = { x: 0, y: 1, z: 0, seed: 3 };
    const [slot] = particleSlots([e], 1, 1, WISP_LIFE_S, WISP_REST_S);
    const tS = slot!.periodS * 2 - slot!.offsetS + WISP_LIFE_S * 0.5;
    const still = wispState(slot!, e, tS, undefined, windAt(tS * 1000, 0, 0, "cursed", true));
    const windy = wispState(slot!, e, tS, undefined, windAt(tS * 1000, 0, 0, "cursed"));
    expect(windy.y).toBe(still.y);
    expect(windy.x).toBeGreaterThan(still.x);
  });
});

describe("freed settling", () => {
  it("starts displaced, ends exactly at rest and overshoots only a little", () => {
    const start = settleOffset(0, 0);
    expect(start.dy).toBeCloseTo(SETTLE_DROP, 12);
    expect(start.scale).toBeCloseTo(SETTLE_SCALE_FROM, 12);
    expect(SETTLE_DROP).toBeGreaterThanOrEqual(0.08);
    expect(SETTLE_DROP).toBeLessThanOrEqual(0.12);
    expect(SETTLE_MS).toBeGreaterThanOrEqual(500);
    expect(SETTLE_MS).toBeLessThanOrEqual(700);
    fc.assert(
      fc.property(fc.double({ min: -1000, max: 3000, noNaN: true }), fc.integer(), (elapsed, seed) => {
        const delay = settleDelay(seed);
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThan(SETTLE_STAGGER_MS);
        expect(settleDelay(seed)).toBe(delay);
        const p = settleOffset(elapsed, delay);
        expect(p.dy).toBeLessThanOrEqual(SETTLE_DROP + 1e-12);
        expect(p.dy).toBeGreaterThanOrEqual(-0.1 * SETTLE_DROP);
        expect(p.scale).toBeGreaterThanOrEqual(SETTLE_SCALE_FROM - 1e-12);
        expect(p.scale).toBeLessThanOrEqual(1.005);
        if (elapsed <= delay) expect(p.dy).toBeCloseTo(SETTLE_DROP, 12);
        if (elapsed >= delay + SETTLE_MS) expect(p).toEqual({ dy: 0, scale: 1 });
        if (elapsed >= SETTLE_TOTAL_MS) expect(p).toEqual({ dy: 0, scale: 1 });
      }),
      { numRuns: 300 },
    );
    // Delays spread over the stagger window.
    const delays = Array.from({ length: 200 }, (_, i) => settleDelay(i * 31 + 5));
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(SETTLE_STAGGER_MS / 2);
  });

  const district = (id: string, lanterns: boolean) => ({ id, lanterns, dark: false, redGlow: false, decor: lanterns ? "lantern" : null, citizenPaths: [], seedAnchor: { q: 0, r: 0 } });
  const view = (mode: "cozy" | "cursed", freed: readonly string[], ids = ["a", "b", "c"]) =>
    ({ mode, ambience: mode === "cursed" ? "night" : "day", citizens: [], districts: ids.map((id) => district(id, mode === "cursed" && freed.includes(id))) }) as unknown as VillageViewModel;

  it("fires only for districts that became freed between two cursed views", () => {
    expect(detectFreedDistricts(view("cursed", []), view("cursed", ["b"]))).toEqual(["b"]);
    expect(detectFreedDistricts(view("cursed", ["b"]), view("cursed", ["b", "c"]))).toEqual(["c"]);
    expect(detectFreedDistricts(view("cursed", ["b"]), view("cursed", ["b"]))).toEqual([]);
    expect(detectFreedDistricts(view("cursed", ["b"]), view("cursed", []))).toEqual([]);
  });

  it("never fires on the initial load, a Preview switch, the JINX, or for new districts", () => {
    // Initial load: no previous view.
    expect(detectFreedDistricts(null, view("cursed", ["a", "b"]))).toEqual([]);
    // JINX swap and Preview Cozy -> Cursed: the previous view is cozy.
    expect(detectFreedDistricts(view("cozy", []), view("cursed", ["a", "b"]))).toEqual([]);
    // Preview Cursed -> Cozy.
    expect(detectFreedDistricts(view("cursed", []), view("cozy", []))).toEqual([]);
    // A district that only now appears (already freed) does not settle.
    expect(detectFreedDistricts(view("cursed", [], ["a"]), view("cursed", ["d"], ["a", "d"]))).toEqual([]);
  });
});
