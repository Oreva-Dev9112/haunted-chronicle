// Task 23.15: round citizens (circular lathe profile, as wide as tall) with the face on the body surface.
// **Validates: Requirements 6.3**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import * as THREE from "three";
import { roundBodyGeometry } from "../../src/web/scene/Citizen";
import {
  BEAN_RADIUS,
  BODY_PROFILE_STEPS,
  BODY_RADIAL_SEGMENTS,
  FACE_MAX_TILT,
  FACE_SURFACE_OUT,
  SQUASH,
  STRETCH,
  SWAY_ROLL,
  VILLAGER_MAX_HEIGHT,
  VILLAGER_MIN_HEIGHT,
  beanProfile,
  bodySurfaceDistance,
  facePlacement,
  gaitShape,
  newFaceSpot,
  villagerLayout,
  type BodyFrame,
} from "../../src/web/scene/walking";

const circle = (t: number) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));

describe("round body profile", () => {
  it("is a circle: matches sqrt(1 - (2t - 1)^2) at every step, widest at t = 0.5, closed at the poles", () => {
    const p = beanProfile();
    expect(p).toHaveLength(BODY_PROFILE_STEPS + 1);
    for (const [r, t] of p) expect(Math.abs(r - circle(t))).toBeLessThan(1e-12);
    expect(p[0]).toEqual([0, 0]);
    expect(p.at(-1)).toEqual([0, 1]);
    const max = Math.max(...p.map(([r]) => r));
    expect(p[BODY_PROFILE_STEPS / 2]![1]).toBe(0.5);
    expect(p[BODY_PROFILE_STEPS / 2]![0]).toBe(max);
    expect(max).toBe(1);
  });

  it("is round near the ends (no lemon tips): radius at t = 0.05 is at least 0.4 of the widest, and the slope at the poles is vertical", () => {
    expect(circle(0.05) / circle(0.5)).toBeGreaterThanOrEqual(0.4);
    expect(circle(0.95) / circle(0.5)).toBeGreaterThanOrEqual(0.4);
    // dr/dt grows without bound toward the poles (vertical tangent), unlike sin(pi t), whose slope stays pi.
    const slope = (t: number, h = 1e-7) => (circle(t + h) - circle(t)) / h;
    expect(slope(1e-4)).toBeGreaterThan(50);
    expect(slope(1e-6)).toBeGreaterThan(500);
    expect(slope(1e-6)).toBeGreaterThan(slope(1e-4));
    // The first ring above the pole is already wide (a dome, not a cone).
    const p = beanProfile();
    expect(p[1]![0]).toBeGreaterThan(0.35);
  });

  it("is as wide as it is tall: 2 x BEAN_RADIUS equals the height in profile units, and the drawn body is within 2%", () => {
    expect(2 * BEAN_RADIUS).toBe(1);
    for (const h of [VILLAGER_MIN_HEIGHT, VILLAGER_MAX_HEIGHT, 0.4]) {
      const l = villagerLayout(h);
      expect(Math.abs(2 * l.bodyRadius - l.height) / l.height).toBeLessThan(0.02);
    }
    const g = roundBodyGeometry();
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    const l = villagerLayout(VILLAGER_MAX_HEIGHT);
    const width = size.x * l.bodyRadius;
    const height = size.y * l.height;
    expect(Math.abs(width - height) / height).toBeLessThan(0.02);
  });

  it("has 32 radial segments and smooth normals: straight down and up at the poles, and along the surface gradient everywhere", () => {
    const g = roundBodyGeometry();
    const pos = g.getAttribute("position");
    const normal = g.getAttribute("normal");
    expect(pos.count).toBe((BODY_RADIAL_SEGMENTS + 1) * (BODY_PROFILE_STEPS + 1));
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n = new THREE.Vector3(normal.getX(i), normal.getY(i), normal.getZ(i));
      expect(n.length()).toBeCloseTo(1, 6); // float32 attributes
      // Scaled to the drawn sphere (x and z by 0.5), the normal points straight out from the centre.
      const s = new THREE.Vector3(x * 0.5, y - 0.5, z * 0.5).normalize();
      const drawn = new THREE.Vector3(n.x / 0.5, n.y, n.z / 0.5).normalize();
      expect(drawn.dot(s)).toBeGreaterThan(1 - 1e-6);
      if (y === 0) expect(n.y).toBe(-1);
      if (y === 1) expect(n.y).toBe(1);
    }
  });
});

describe("face on the body surface", () => {
  // Body frames as drawn in Citizen.tsx, with squash, stretch and roll anywhere in their bounds.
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
  // Cameras all around and above (including straight overhead and level with the body).
  const cameraArb = fc.record({
    azimuth: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
    elevation: fc.double({ min: -0.05, max: Math.PI / 2, noNaN: true }),
    distance: fc.double({ min: 1, max: 120, noNaN: true }),
  });

  it("sits within 2% of the surface, tilted up at most 35 degrees, from any camera angle and any squash or stretch", () => {
    fc.assert(
      fc.property(bodyArb, cameraArb, fc.double({ min: -0.15, max: 0.15, noNaN: true }), (body, cam, glance) => {
        const camera = {
          x: body.x + Math.cos(cam.elevation) * Math.sin(cam.azimuth) * cam.distance,
          y: body.y + Math.sin(cam.elevation) * cam.distance,
          z: body.z + Math.cos(cam.elevation) * Math.cos(cam.azimuth) * cam.distance,
        };
        const f = facePlacement(body, camera, newFaceSpot(), glance);
        const dx = f.x - body.x;
        const dy = f.y - body.y;
        const dz = f.z - body.z;
        const d = Math.hypot(dx, dy, dz);
        const surface = bodySurfaceDistance(body, dx / d, dy / d, dz / d);
        expect(Math.abs(d / surface - 1)).toBeLessThanOrEqual(0.02);
        expect(d / surface).toBeCloseTo(FACE_SURFACE_OUT, 9);
        const tilt = Math.atan2(dy, Math.hypot(dx, dz));
        expect(tilt).toBeLessThanOrEqual(FACE_MAX_TILT + 1e-9);
        expect(f.tilt).toBeLessThanOrEqual(FACE_MAX_TILT + 1e-9);
        // Faces the camera side: the face direction points toward the camera horizontally (up to the glance).
        const camFlat = Math.hypot(camera.x - body.x, camera.z - body.z);
        if (camFlat > 1e-3) {
          const cos = (dx * (camera.x - body.x) + dz * (camera.z - body.z)) / (Math.hypot(dx, dz) * camFlat);
          expect(cos).toBeGreaterThan(Math.cos(0.15) - 1e-9);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("stays on the upper front at 35 degrees with the camera high above (no eyes on top)", () => {
    const l = villagerLayout(VILLAGER_MAX_HEIGHT);
    const shape = gaitShape(0, 0, false, false);
    const body: BodyFrame = { x: 0, y: l.bodyY, z: 0, radius: l.bodyRadius * shape.scaleXZ, halfHeight: l.bodyHalfHeight * shape.scaleY, heading: 0, roll: 0 };
    const f = facePlacement(body, { x: 0, y: 30, z: 5 }, newFaceSpot());
    expect(f.tilt).toBeCloseTo(FACE_MAX_TILT, 9);
    expect(f.z).toBeGreaterThan(0);
    expect(f.y - body.y).toBeLessThan(0.6 * l.bodyRadius * FACE_SURFACE_OUT);
    // Straight overhead: still the upper front, along the heading.
    const top = facePlacement({ ...body, heading: Math.PI / 2 }, { x: 0, y: 30, z: 0 }, newFaceSpot());
    expect(top.tilt).toBeCloseTo(FACE_MAX_TILT, 9);
    expect(top.x).toBeGreaterThan(0);
    // A level camera: the face looks straight at it, on the equator.
    const level = facePlacement(body, { x: 0, y: body.y, z: 10 }, newFaceSpot());
    expect(level.tilt).toBe(0);
    expect(level.z).toBeCloseTo(l.bodyRadius * FACE_SURFACE_OUT, 9);
  });

  it("writes into the given object (no allocation per frame)", () => {
    const out = newFaceSpot();
    const body: BodyFrame = { x: 1, y: 0.2, z: 2, radius: 0.2, halfHeight: 0.2, heading: 0.3, roll: 0.02 };
    expect(facePlacement(body, { x: 5, y: 9, z: 7 }, out)).toBe(out);
  });
});
