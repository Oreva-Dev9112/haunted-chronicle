// The finish dawn: pure helpers (task 17.2 follow-up). **Validates: Requirements 13.3, 13.7, 13.8**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { cozyView, cursedView } from "@core/view";
import type { WorldState } from "@core/types";
import {
  CURSED_TITLE,
  DAWN_LOOK,
  RING_GOLD,
  RING_RED,
  batFlight,
  castleEyeOpenness,
  cloudDawnColor,
  dawnFogRange,
  dawnGround,
  dawnLook,
  dawnSky,
  dawnTarget,
  ringColors,
  stepDawn,
  sunElevationDeg,
  titleBlend,
  titleText,
  warmth,
} from "../../src/web/state/dawn";
import { DAY, FOG_FAR, FOG_NEAR, NIGHT } from "../../src/web/scene/Sky";
import { GRAIN_DAY, grainAmountFor } from "../../src/web/scene/sceneMath";

/** Step at 60 fps until `pred` holds; returns the elapsed ms. */
function run(from: number, target: number, pred: (v: number) => boolean): { ms: number; v: number } {
  let v = from;
  let ms = 0;
  while (!pred(v) && ms < 20000) {
    v = stepDawn(v, target, 1000 / 60, false);
    ms += 1000 / 60;
  }
  return { ms, v };
}

describe("dawnTarget", () => {
  const world = (finished: boolean) =>
    ({ phase: "cursed", finished, jinxSeq: 1, citizens: [], districts: [], castle: { dark: false }, tombstones: [], chronicle: [] }) as unknown as WorldState;
  it("is 1 when finished and 0 when not (flag and cursed view)", () => {
    expect(dawnTarget(true)).toBe(1);
    expect(dawnTarget(false)).toBe(0);
    expect(dawnTarget(cursedView(world(true)))).toBe(1);
    expect(dawnTarget(cursedView(world(false)))).toBe(0);
    expect(dawnTarget(null)).toBe(0);
  });
  it("never dawns in the Cozy view, even for a finished world", () => {
    expect(cozyView(world(true)).finished).toBe(false);
    expect(dawnTarget(cozyView(world(true)))).toBe(0);
  });
});

describe("stepDawn", () => {
  it("rises to 1 in about 4000 ms", () => {
    const r = run(0, 1, (v) => v >= 1);
    expect(r.ms).toBeGreaterThanOrEqual(3500);
    expect(r.ms).toBeLessThanOrEqual(4200);
  });
  it("falls back to 0 in about 1500 ms", () => {
    const r = run(1, 0, (v) => v <= 0);
    expect(r.ms).toBeGreaterThanOrEqual(1300);
    expect(r.ms).toBeLessThanOrEqual(1700);
  });
  it("jumps in a single step under reduced motion", () => {
    expect(stepDawn(0, 1, 16, true)).toBe(1);
    expect(stepDawn(1, 0, 16, true)).toBe(0);
  });
  it("stays within 0..1, moves toward the target and never overshoots", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom(0, 1), fc.double({ min: 0, max: 10000, noNaN: true }), (cur, target, dt) => {
        const next = stepDawn(cur, target, dt, false);
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThanOrEqual(1);
        expect(Math.abs(next - target)).toBeLessThanOrEqual(Math.abs(cur - target) + 1e-12);
      }),
      { numRuns: 100 },
    );
  });
});

describe("dawn 1 (finished)", () => {
  const look = dawnLook(NIGHT, 1);
  const [cursedNear, cursedFar] = [FOG_NEAR, FOG_FAR];
  it("lifts the fog beyond the cursed and cozy range", () => {
    const [near, far] = dawnFogRange([cursedNear, cursedFar], 1);
    expect(far).toBeGreaterThan(cursedFar);
    expect(far).toBeGreaterThanOrEqual(FOG_FAR);
    expect(near).toBeGreaterThan(cursedNear);
  });
  it("is brighter than cozy, with a lower, warmer, stronger sun", () => {
    expect(look.exposure).toBeGreaterThan(DAY.exposure);
    expect(look.exposure).toBeGreaterThan(1.05);
    expect(sunElevationDeg(look.sunPos)).toBeLessThan(sunElevationDeg(DAY.sunPos));
    expect(warmth(look.sun)).toBeGreaterThan(warmth(DAY.sun));
    expect(look.sunIntensity).toBeGreaterThan(DAY.sunIntensity);
    expect(look).toEqual(DAWN_LOOK);
  });
  it("has a warm gradient sky, warm white clouds, no bats, closed eyes, a gold ring and the project's name", () => {
    const sky = dawnSky(NIGHT.bg, 1);
    expect(warmth(sky.bottom)).toBeGreaterThan(warmth(sky.top));
    expect(warmth(cloudDawnColor(1))).toBeGreaterThan(warmth(cloudDawnColor(0)));
    expect(batFlight(1).present).toBe(false);
    expect(castleEyeOpenness(1)).toBe(0);
    expect(ringColors(1)).toEqual({ color: RING_GOLD.color, emissive: RING_GOLD.emissive });
    expect(titleText(1, "my-project")).toBe("my-project");
    expect(titleBlend(1)).toEqual({ cursed: 0, project: 1 });
  });
  it("keeps the grain no stronger than cozy", () => {
    expect(grainAmountFor("night")).toBeLessThanOrEqual(GRAIN_DAY);
  });
});

describe("dawn 0 (cursed)", () => {
  it("equals the night look and the cursed settings", () => {
    expect(dawnLook(NIGHT, 0)).toEqual(NIGHT);
    expect(dawnFogRange([FOG_NEAR, FOG_FAR], 0)).toEqual([FOG_NEAR, FOG_FAR]);
    const b = batFlight(0);
    expect(b).toMatchObject({ present: true, outward: 0, up: 0, scale: 1 });
    expect(castleEyeOpenness(0)).toBe(1);
    expect(ringColors(0)).toEqual({ color: RING_RED.color, emissive: RING_RED.emissive });
    expect(titleText(0, "my-project")).toBe(CURSED_TITLE);
    expect(CURSED_TITLE).toBe("Nevermerge");
    expect(titleBlend(0)).toEqual({ cursed: 1, project: 0 });
  });
});

describe("in between", () => {
  const steps = Array.from({ length: 41 }, (_, i) => i / 40);
  const monotone = (f: (d: number) => number, dir: 1 | -1) => {
    for (let i = 1; i < steps.length; i++) expect((f(steps[i]!) - f(steps[i - 1]!)) * dir).toBeGreaterThanOrEqual(-1e-9);
  };
  it("moves monotonically from cursed to dawn", () => {
    monotone((d) => dawnFogRange([FOG_NEAR, FOG_FAR], d)[1], 1);
    monotone((d) => dawnLook(NIGHT, d).exposure, 1); // the dim cursed 0.88 rises to the brighter 1.25 dawn
    monotone((d) => dawnLook(NIGHT, d).sunIntensity, 1);
    monotone((d) => sunElevationDeg(dawnLook(NIGHT, d).sunPos), -1);
    monotone((d) => warmth(dawnLook(NIGHT, d).sun), 1);
    monotone((d) => batFlight(d).outward, 1);
    monotone((d) => batFlight(d).scale, -1);
    monotone((d) => castleEyeOpenness(d), -1);
    monotone((d) => titleBlend(d).project, 1);
    monotone((d) => titleBlend(d).cursed, -1);
  });
  it("the bats are gone by dawn 0.6 and back while it is lower", () => {
    expect(batFlight(0.6).present).toBe(false);
    expect(batFlight(0.59).present).toBe(true);
    expect(batFlight(0.3).present).toBe(true);
  });
  it("the title shows only the project name once finished and Nevermerge without a project name", () => {
    expect(titleText(1, null)).toBe(CURSED_TITLE);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (d) => {
        const b = titleBlend(d);
        expect(b.cursed + b.project).toBeCloseTo(1, 9);
      }),
      { numRuns: 100 },
    );
  });
});

describe("dawnGround", () => {
  it("eases from the night colour to the cozy grass and ends on the grass, never white", () => {
    const night = "#34483f";
    const grass = "#5fa04a";
    expect(dawnGround(night, grass, 0)).toBe(night);
    expect(dawnGround(night, grass, 1)).toBe(grass);
    for (let i = 0; i <= 20; i++) expect(dawnGround(night, grass, i / 20)).not.toBe("#ffffff");
  });
});
