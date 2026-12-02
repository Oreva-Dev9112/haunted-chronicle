// Task 23.16: lit, curved, better-proportioned faces.
// **Validates: Requirements 6.3, 7.10**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import * as THREE from "three";
import { bodyColor, citizenBodyColor } from "../../src/web/scene/Citizen";
import {
  FACE_COZY_CAP,
  FACE_LAYOUT,
  FACE_NIGHT_CAP,
  FACE_PATCH_SEGMENTS,
  INK_LUMA,
  faceAlbedoLuma,
  faceMatrix,
  facePatchGrid,
  facePatchWorldPoint,
  faceShade,
  luma,
  surfaceRatio,
} from "../../src/web/scene/faceLayout";
import {
  FACE_MAX_TILT,
  FACE_SURFACE_OUT,
  SQUASH,
  STRETCH,
  SWAY_ROLL,
  VILLAGER_MAX_HEIGHT,
  VILLAGER_MIN_HEIGHT,
  newFaceSpot,
  villagerLayout,
  type BodyFrame,
} from "../../src/web/scene/walking";

// Baseline: the face before 23.16 (a flat card of 0.42 height on a body of radius 0.5 height, with
// marks drawn 1.5 times a 128 px layout). Angles are in radians of the ball's surface.
const OLD_CARD_ANGLE = 0.42 / 0.5;
const OLD_EYE_X_ANGLE = 0.28 * OLD_CARD_ANGLE; // eyes at +- 24 px * 1.5 of 128
const OLD_MOUTH_WIDTH_ANGLE = (30.4 * 1.5) / 128 * OLD_CARD_ANGLE;
const OLD_MOUTH_THICKNESS_ANGLE = (6 * 1.5) / 128 * OLD_CARD_ANGLE;

const L = FACE_LAYOUT;
const arc = (share: number): number => share * L.angularSize;

describe("face patch size and shape", () => {
  it("is about 1.67 times the card of 23.15 (1.4 rad; was 1.3 times, 1.092 rad, until the cartoon faces of 23.23)", () => {
    expect(L.angularSize).toBe(1.4);
    expect(L.angularSize / OLD_CARD_ANGLE).toBeGreaterThan(1.62);
    expect(L.angularSize / OLD_CARD_ANGLE).toBeLessThan(1.7);
    const grid = facePatchGrid();
    let widest = 0;
    for (let k = 0; k < grid.positions.length; k += 3) {
      const [x, y, z] = [grid.positions[k]!, grid.positions[k + 1]!, grid.positions[k + 2]!];
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
      widest = Math.max(widest, Math.abs(Math.asin(y)));
    }
    expect(2 * widest).toBeCloseTo(L.angularSize, 4);
    expect(grid.index.length).toBe(FACE_PATCH_SEGMENTS * FACE_PATCH_SEGMENTS * 6);
  });

  const bodyArb = fc
    .record({
      h: fc.double({ min: VILLAGER_MIN_HEIGHT, max: VILLAGER_MAX_HEIGHT, noNaN: true }),
      scaleY: fc.double({ min: 1 - SQUASH, max: 1 + STRETCH, noNaN: true }),
      heading: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
      roll: fc.double({ min: -SWAY_ROLL, max: SWAY_ROLL, noNaN: true }),
      x: fc.double({ min: -20, max: 20, noNaN: true }),
      z: fc.double({ min: -20, max: 20, noNaN: true }),
    })
    .map(({ h, scaleY, heading, roll, x, z }): BodyFrame => {
      const l = villagerLayout(h);
      const half = (h * scaleY) / 2;
      return { x, y: half, z, radius: l.bodyRadius / Math.sqrt(scaleY), halfHeight: half, heading, roll };
    });
  const cameraArb = fc.record({
    azimuth: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
    elevation: fc.double({ min: -0.05, max: Math.PI / 2, noNaN: true }),
    distance: fc.double({ min: 1, max: 120, noNaN: true }),
  });

  it("every vertex stays within 2% of 1.01 x the body surface, for any camera angle, glance, squash and stretch; tilt at most 35 degrees", () => {
    const grid = facePatchGrid();
    const world = { x: 0, y: 0, z: 0 };
    const p = { x: 0, y: 0, z: 0 };
    fc.assert(
      fc.property(bodyArb, cameraArb, fc.double({ min: -0.15, max: 0.15, noNaN: true }), (body, cam, glance) => {
        const camera = {
          x: body.x + Math.cos(cam.elevation) * Math.sin(cam.azimuth) * cam.distance,
          y: body.y + Math.sin(cam.elevation) * cam.distance,
          z: body.z + Math.cos(cam.elevation) * Math.cos(cam.azimuth) * cam.distance,
        };
        for (let k = 0; k < grid.positions.length; k += 3) {
          p.x = grid.positions[k]!;
          p.y = grid.positions[k + 1]!;
          p.z = grid.positions[k + 2]!;
          facePatchWorldPoint(body, camera, glance, p, world);
          const ratio = surfaceRatio(body, world);
          expect(Math.abs(ratio - FACE_SURFACE_OUT)).toBeLessThanOrEqual(0.02);
        }
        // The patch centre is the face spot: tilted up at most 35 degrees.
        const spot = faceMatrix(body, camera, glance, newFaceSpot(), new Array<number>(16).fill(0));
        expect(spot.tilt).toBeLessThanOrEqual(FACE_MAX_TILT + 1e-9);
        facePatchWorldPoint(body, camera, glance, { x: 0, y: 0, z: 1 }, world);
        expect(world.x).toBeCloseTo(spot.x, 6);
        expect(world.y).toBeCloseTo(spot.y, 6);
        expect(world.z).toBeCloseTo(spot.z, 6);
        const tilt = Math.atan2(world.y - body.y, Math.hypot(world.x - body.x, world.z - body.z));
        expect(tilt).toBeLessThanOrEqual(FACE_MAX_TILT + 1e-9);
      }),
      { numRuns: 100 },
    );
  });

  it("writes into the given matrix (no allocation per frame) with a bottom row of 0 0 0 1", () => {
    const out = new Array<number>(16).fill(7);
    const body: BodyFrame = { x: 1, y: 0.2, z: 2, radius: 0.2, halfHeight: 0.2, heading: 0.3, roll: 0.02 };
    faceMatrix(body, { x: 5, y: 9, z: 7 }, 0, newFaceSpot(), out);
    expect([out[3], out[7], out[11], out[15]]).toEqual([0, 0, 0, 1]);
    expect(out.every(Number.isFinite)).toBe(true);
  });
});

describe("face layout", () => {
  it("has eyes further apart than before and below the middle of the patch", () => {
    expect(arc(L.eyeX)).toBeGreaterThan(OLD_EYE_X_ANGLE * 1.3);
    expect(L.eyeY).toBeLessThan(0);
    expect(L.eyeY).toBeGreaterThan(-0.1); // only slightly below
  });

  it("has the smile just under the eyes, wider and thicker than before", () => {
    const eyeBottom = L.eyeY - L.eyeRadius;
    expect(L.mouthY).toBeLessThan(L.eyeY);
    expect(L.mouthY).toBeGreaterThan(-0.5 + L.mouthThickness); // inside the patch bottom
    expect(L.eyeY - L.mouthY).toBeLessThanOrEqual(0.2); // just under the eyes
    expect(eyeBottom - (L.mouthY + L.mouthThickness / 2)).toBeLessThan(0.1);
    expect(arc(L.mouthWidth)).toBeGreaterThan(OLD_MOUTH_WIDTH_ANGLE);
    expect(arc(L.mouthThickness)).toBeGreaterThan(OLD_MOUTH_THICKNESS_ANGLE);
  });

  it("has cheeks under the outer corners of the eyes, inside the patch", () => {
    const outerEye = L.eyeX + L.eyeRadius;
    expect(Math.abs(L.cheekX - outerEye)).toBeLessThanOrEqual(0.06);
    expect(L.cheekY).toBeLessThan(L.eyeY);
    expect(L.cheekX + L.cheekRadius).toBeLessThan(0.5);
    // The smile ends before the cheeks begin.
    expect(L.mouthWidth / 2).toBeLessThan(L.cheekX - L.cheekRadius);
  });
});

describe("face lighting rule", () => {
  const lum = (c: THREE.Color): number => luma(c.r, c.g, c.b);
  const bodyLumas: number[] = [];
  for (let seed = 0; seed < 200; seed++) {
    bodyLumas.push(lum(citizenBodyColor({ seed, redTint: false }, new THREE.Color())));
    bodyLumas.push(lum(citizenBodyColor({ seed, redTint: true }, new THREE.Color())));
  }

  it("never lets a face mark be brighter than the body at night, under any light", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 20, noNaN: true }),
        (body, feature, light) => {
          const s = faceShade(body, feature, light, true);
          expect(s.face).toBeLessThanOrEqual(s.body * FACE_NIGHT_CAP + 1e-12);
          expect(faceShade(body, feature, light, false).face).toBeLessThanOrEqual(body * FACE_COZY_CAP * light + 1e-12);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("keeps the ink dark against every body in Cozy and at night (readable contrast), and white eyes within the cap", () => {
    for (const night of [false, true]) {
      for (const b of bodyLumas) {
        expect(faceAlbedoLuma(b, INK_LUMA, night)).toBe(INK_LUMA); // ink is never raised or capped
        expect((b + 0.05) / (INK_LUMA + 0.05)).toBeGreaterThanOrEqual(2.5);
        const white = faceAlbedoLuma(b, 1, night);
        expect(white).toBeLessThanOrEqual((night ? FACE_NIGHT_CAP : FACE_COZY_CAP) * b + 1e-12);
        // Cozy: the whites stay at least as bright as the body.
        if (!night) expect(white).toBeGreaterThanOrEqual(b - 1e-12);
      }
    }
    expect(FACE_COZY_CAP).toBeGreaterThan(FACE_NIGHT_CAP);
  });

  it("matches the body colour the instances use", () => {
    const p = bodyColor(7);
    const c = citizenBodyColor({ seed: 7, redTint: false }, new THREE.Color());
    const expected = new THREE.Color().setHSL(p.hue / 360, p.saturation / 100, p.lightness / 100);
    expect(c.equals(expected)).toBe(true);
  });
});
