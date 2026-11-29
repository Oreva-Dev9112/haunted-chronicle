import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  FACE_ACTIVE_SCALE,
  FACE_MAX_HOUSE_FRACTION,
  FACE_SIZE,
  HOUSE_FRONT_MAX_Z,
  MAX_GLOW_IRRADIANCE,
  MIN_HOUSE_HEIGHT,
  SCAFFOLD_FRONT_MAX_Z,
  TALLEST_HOUSE_HEIGHT,
  TILT_BLUR_CLOSE,
  TILT_BLUR_WIDE,
  cappedGlowIntensity,
  faceOffsetFor,
  faceTopZ,
  glowLightFor,
  tiltShiftBlurFor,
} from "../../src/web/scene/sceneMath";

describe("face size and placement", () => {
  it("a face, even when hovered, is at most 40% of the lowest house", () => {
    expect(FACE_SIZE * FACE_ACTIVE_SCALE).toBeLessThanOrEqual(FACE_MAX_HOUSE_FRACTION * MIN_HOUSE_HEIGHT);
  });

  it("the sprite's top edge never leans into its own house, at any camera pitch", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: Math.PI / 2, noNaN: true }), fc.constantFrom("normal", "broken", "halfBuilt", "scaffold"), (pitch, state) => {
        const [, z] = faceOffsetFor(state);
        const front = state === "scaffold" ? SCAFFOLD_FRONT_MAX_Z : HOUSE_FRONT_MAX_Z;
        expect(faceTopZ(z, FACE_SIZE * FACE_ACTIVE_SCALE, pitch)).toBeGreaterThan(front);
      }),
      { numRuns: 100 },
    );
  });
});

describe("tilt-shift blur by camera distance", () => {
  it("is full at the fitted distance and beyond, almost none close up", () => {
    expect(tiltShiftBlurFor(40, 40)).toBeCloseTo(TILT_BLUR_WIDE, 6);
    expect(tiltShiftBlurFor(80, 40)).toBeCloseTo(TILT_BLUR_WIDE, 6);
    expect(tiltShiftBlurFor(6, 40)).toBeCloseTo(TILT_BLUR_CLOSE, 6);
    expect(TILT_BLUR_CLOSE).toBeLessThan(TILT_BLUR_WIDE / 10);
    expect(tiltShiftBlurFor(Number.NaN, 40)).toBe(TILT_BLUR_WIDE);
    expect(tiltShiftBlurFor(10, 0)).toBe(TILT_BLUR_WIDE);
  });

  it("never decreases as the camera moves away and stays in range", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 200, noNaN: true }), fc.double({ min: 0, max: 200, noNaN: true }), fc.double({ min: 1, max: 200, noNaN: true }), (a, b, fit) => {
        const [near, far] = a <= b ? [a, b] : [b, a];
        const bn = tiltShiftBlurFor(near, fit);
        expect(bn).toBeLessThanOrEqual(tiltShiftBlurFor(far, fit) + 1e-12);
        expect(bn).toBeGreaterThanOrEqual(TILT_BLUR_CLOSE - 1e-12);
        expect(bn).toBeLessThanOrEqual(TILT_BLUR_WIDE + 1e-12);
      }),
      { numRuns: 100 },
    );
  });
});

describe("district glow light cap", () => {
  it("keeps light on the tallest roof under the cap", () => {
    for (const kind of ["sick", "freed"] as const) {
      const l = glowLightFor(kind, 3);
      expect(l.intensity).toBeGreaterThan(0);
      expect(l.intensity / (l.height - TALLEST_HOUSE_HEIGHT) ** l.decay).toBeLessThanOrEqual(MAX_GLOW_IRRADIANCE + 1e-9);
      expect(l.distance).toBeGreaterThan(3);
    }
  });

  it("never raises a requested intensity and handles bad input", () => {
    expect(cappedGlowIntensity(1, 10)).toBe(1);
    expect(cappedGlowIntensity(1000, 3)).toBeLessThan(1000);
    expect(cappedGlowIntensity(Number.NaN, 3)).toBe(0);
    expect(cappedGlowIntensity(-5, 3)).toBe(0);
  });
});
