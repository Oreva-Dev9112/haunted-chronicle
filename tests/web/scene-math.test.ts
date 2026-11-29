import { describe, expect, it } from "vitest";
import * as THREE from "three";
import fc from "fast-check";
import {
  BAT_MIN_CAMERA_DISTANCE,
  CASTLE_HEIGHT_FALLBACK,
  CLOUD_MIN_HEIGHT,
  DECOR_OFFSETS,
  DECOR_SCALE,
  GRAIN_DAY,
  GRAIN_NIGHT,
  TILT_BLUR_CLOSE,
  TILT_BLUR_WIDE,
  TILT_FEATHER,
  TILT_FOCUS_AREA,
  batOrbitPoint,
  cloudPlacement,
  cloudScale,
  cloudSlots,
  decorSpots,
  grainAmountFor,
  keepAwayFrom,
  landWorldRadius,
  orbHeightFor,
  tiltShiftBlurFor,
} from "../../src/web/scene/sceneMath";
import { REFERENCE_POSITION, islandScale } from "../../src/web/scene/camera";

describe("cloud ring placement", () => {
  it("keeps every cloud on the edge ring and above the castle, at any time", () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 40 }), fc.double({ min: 0, max: 100000, noNaN: true }), (r, t) => {
        const slots = cloudSlots(9);
        slots.forEach((s, i) => {
          const c = cloudPlacement(s, i, 9, t, r, islandScale(r));
          expect(c.radius).toBeGreaterThan(landWorldRadius(r) * 0.8);
          expect(c.radius).toBeLessThan(landWorldRadius(r) * 1.05);
          expect(Math.hypot(c.x, c.z)).toBeCloseTo(c.radius, 6);
          expect(c.y).toBeGreaterThanOrEqual(CLOUD_MIN_HEIGHT * 0.8);
        });
      }),
      { numRuns: 100 },
    );
  });
  it("clouds are about half the old size", () => {
    for (const s of cloudSlots(9)) expect(cloudScale(s, 1)).toBeLessThanOrEqual(1);
  });
});

describe("bats", () => {
  it("never end up closer to the camera than the minimum distance", () => {
    const v = fc.double({ min: -80, max: 80, noNaN: true });
    fc.assert(
      fc.property(fc.tuple(v, v, v), fc.tuple(v, v, v), (p, cam) => {
        const out = keepAwayFrom(p, cam);
        expect(Math.hypot(out[0] - cam[0], out[1] - cam[1], out[2] - cam[2])).toBeGreaterThanOrEqual(BAT_MIN_CAMERA_DISTANCE - 1e-6);
      }),
      { numRuns: 100 },
    );
  });
  it("orbit stays far from the default camera without any push", () => {
    for (const r of [5, 9, 15]) {
      const k = islandScale(r);
      const cam = REFERENCE_POSITION.map((n) => n * k);
      for (let i = 0; i < 9; i++)
        for (let t = 0; t < 120; t += 3) {
          const p = batOrbitPoint(i, 9, t, 0.5, r, k);
          expect(Math.hypot(p[0] - cam[0]!, p[1] - cam[1]!, p[2] - cam[2]!)).toBeGreaterThan(BAT_MIN_CAMERA_DISTANCE);
        }
    }
  });
});

describe("decor", () => {
  it("is much smaller than a house (0.9 to 1.3 high) and sits inside the house tile", () => {
    // Measured kit heights: lantern 0.93, jack-o\'-lantern 1.3, candles 0.79. Smallest house is 0.93.
    expect(DECOR_SCALE.lantern * 0.93).toBeLessThan(0.5);
    expect(DECOR_SCALE.jackOLantern * 1.3).toBeLessThan(0.5);
    expect(DECOR_SCALE.candles * 0.79).toBeLessThan(0.5);
    for (const [dx, dz] of DECOR_OFFSETS) {
      expect(Math.abs(dx)).toBeLessThanOrEqual(1);
      expect(Math.abs(dz)).toBeLessThanOrEqual(1.15 - Math.abs(dx) * 0.577);
    }
  });
  it("uses at most three of the district's own tiles", () => {
    const tiles = Array.from({ length: 7 }, (_, i) => ({ q: i, r: 0 }));
    const spots = decorSpots(tiles);
    expect(spots).toHaveLength(3);
    for (const s of spots) expect(tiles).toContainEqual(s.tile);
    expect(decorSpots([])).toEqual([]);
  });
});

describe("orb and grain", () => {
  it("orb floats two castle heights up", () => {
    expect(orbHeightFor(4)).toBe(8);
    expect(orbHeightFor(Number.NaN)).toBe(CASTLE_HEIGHT_FALLBACK * 2);
  });
  it("grain is a third as strong at night", () => {
    expect(grainAmountFor("day")).toBe(GRAIN_DAY);
    expect(grainAmountFor("night")).toBe(GRAIN_NIGHT);
    expect(GRAIN_NIGHT / GRAIN_DAY).toBeCloseTo(1 / 3, 5);
  });
});

describe("default camera framing", () => {
  const camera = () => {
    const cam = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 500);
    cam.position.set(...REFERENCE_POSITION);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return cam;
  };
  it("keeps several clouds at least partly in frame at any moment (radius 9)", () => {
    const cam = camera();
    const slots = cloudSlots(9);
    for (const t of [0, 60, 300, 1200]) {
      let inFrame = 0;
      slots.forEach((s, i) => {
        const c = cloudPlacement(s, i, 9, t, 9, 1);
        const v = new THREE.Vector3(c.x, c.y, c.z).project(cam);
        if (Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1) inFrame++;
      });
      expect(inFrame).toBeGreaterThanOrEqual(4);
    }
  });
  it("floats the orb clear of the castle top, and above it on screen", () => {
    const castle = CASTLE_HEIGHT_FALLBACK;
    const orb = orbHeightFor(castle);
    const radius = 0.55;
    console.log(`castle ${castle}, orb centre ${orb}, orb bottom ${orb - radius}, clearance ${orb - radius - castle}`);
    expect(orb - radius - castle).toBeGreaterThan(2);
    const cam = camera();
    const top = new THREE.Vector3(0, castle, 0).project(cam);
    const o = new THREE.Vector3(0, orb, 0).project(cam);
    console.log(`screen y castle top ${top.y.toFixed(2)}, orb ${o.y.toFixed(2)}`);
    expect(o.y - top.y).toBeGreaterThan(0.2);
  });
});

describe("gentle tilt-shift", () => {
  it("keeps the central band broad and wide blur within the requested gentle range", () => {
    expect(TILT_FOCUS_AREA - TILT_FEATHER).toBeGreaterThanOrEqual(0.325);
    expect(TILT_FOCUS_AREA - TILT_FEATHER).toBeLessThanOrEqual(0.375);
    expect(TILT_BLUR_WIDE).toBeGreaterThanOrEqual(0.04);
    expect(TILT_BLUR_WIDE).toBeLessThanOrEqual(0.07);
  });

  it("approaches zero in close-up and increases smoothly to the wide value", () => {
    expect(TILT_BLUR_CLOSE).toBeLessThanOrEqual(0.005);
    expect(tiltShiftBlurFor(20, 100)).toBe(TILT_BLUR_CLOSE);
    expect(tiltShiftBlurFor(60, 100)).toBeGreaterThan(TILT_BLUR_CLOSE);
    expect(tiltShiftBlurFor(100, 100)).toBe(TILT_BLUR_WIDE);
  });
});