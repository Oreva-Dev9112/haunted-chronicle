// Task 23.15: the camera's zoom and orbit limits keep it clear of the Chronicler orb.
// **Validates: Requirements 15.5**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { deriveWorldState } from "@core/world";
import { cozyView } from "@core/view";
import type { Snapshot } from "@core/types";
import {
  MAX_POLAR_ANGLE,
  MIN_CAMERA_DISTANCE,
  MIN_CAMERA_HEIGHT,
  REFERENCE_FOV,
  cameraObstacles,
  fitCamera,
  focusPose,
  guardCamera,
  keepCameraClear,
  orbAngularSize,
  orbKeepOut,
  orbKeepOutRadius,
  type OrbKeepOut,
} from "../../src/web/scene/camera";
import { directorFrame, directorShots } from "../../src/web/scene/director";
import { ORB_BOB, ORB_EXTENT, orbHeightFor } from "../../src/web/scene/sceneMath";
import { ORB_HEIGHT, ORB_RADIUS } from "../../src/web/scene/ChroniclerOrb";

const snapshot = (n: number): Snapshot => ({
  projectName: "p",
  files: Array.from({ length: n }, (_, i) => ({ path: `src/f${i % 6}/file${i}.ts` })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});
const view = cozyView(deriveWorldState(snapshot(60), null, { nowMs: 0 }).world);
const obstacles = cameraObstacles(view.citizens);
const fit = fitCamera(8);

/** Worst case: the orb's ring seen from the camera, with the orb anywhere in its float. */
function worstShare(p: readonly [number, number, number], orb: OrbKeepOut, fov = REFERENCE_FOV): number {
  let worst = 0;
  for (const bob of [-ORB_BOB, 0, ORB_BOB]) worst = Math.max(worst, orbAngularSize(p, [orb.x, orb.y + bob, orb.z]));
  return worst / ((fov * Math.PI) / 180);
}

function expectClear(p: readonly [number, number, number], orb: OrbKeepOut): void {
  expect(Math.hypot(p[0] - orb.x, p[1] - orb.y, p[2] - orb.z)).toBeGreaterThanOrEqual(orb.r - 1e-9);
  expect(worstShare(p, orb)).toBeLessThan(0.35);
  // Still above the grass and out of every model.
  expect(p[1]).toBeGreaterThanOrEqual(MIN_CAMERA_HEIGHT);
  expect(keepCameraClear(p, obstacles)).toEqual([p[0], p[1], p[2]]);
}

describe("orb keep-out", () => {
  it("is sized from the orb's real extent and float, so its angular size stays under 35% of the fov at the edge", () => {
    expect(ORB_EXTENT).toBeCloseTo(ORB_RADIUS * 1.5 + 0.05, 12);
    const orb = orbKeepOut(ORB_HEIGHT);
    expect(orb.y).toBe(orbHeightFor(Number.NaN));
    expect(orb.r).toBe(orbKeepOutRadius(REFERENCE_FOV));
    expect(worstShare([orb.x, orb.y + orb.r, orb.z], orb)).toBeLessThan(0.35);
    expect(worstShare([orb.x + orb.r, orb.y, orb.z], orb)).toBeLessThan(0.35);
    // Without the limit, the closest orbit around the castle would let the orb fill a large share of the view.
    expect(worstShare([orb.x, orb.y - 1, orb.z + 1], orb)).toBeGreaterThan(0.35);
  });

  it("guarded cameras stay outside the keep-out sphere for any orbit, pan and zoom input (and above the grass, out of every model)", () => {
    const orb = orbKeepOut(ORB_HEIGHT);
    fc.assert(
      fc.property(
        fc.double({ min: -12, max: 12, noNaN: true }),
        fc.double({ min: -12, max: 12, noNaN: true }),
        fc.double({ min: 0, max: MAX_POLAR_ANGLE, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: MIN_CAMERA_DISTANCE, max: fit.distance * 2, noNaN: true }),
        (tx, tz, polar, azimuth, distance) => {
          // Orbit target panned over the island (on the ground), camera on the orbit sphere around it.
          const p: [number, number, number] = [tx + Math.sin(polar) * Math.sin(azimuth) * distance, Math.cos(polar) * distance, tz + Math.sin(polar) * Math.cos(azimuth) * distance];
          expectClear(guardCamera(p, obstacles, orb), orb);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("guards any position at all, including inside the orb, at its centre and right below it", () => {
    const orb = orbKeepOut(ORB_HEIGHT);
    fc.assert(
      fc.property(
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.double({ min: -2, max: 20, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        (x, y, z) => expectClear(guardCamera([orb.x + x, y, orb.z + z], obstacles, orb), orb),
      ),
      { numRuns: 300 },
    );
    for (const p of [[orb.x, orb.y, orb.z], [orb.x, 1, orb.z], [orb.x, orb.y + 0.5, orb.z]] as const) expectClear(guardCamera(p, obstacles, orb), orb);
  });

  it("leaves a camera that is already clear alone, and holds for a kit-measured orb height and other fovs", () => {
    const orb = orbKeepOut(ORB_HEIGHT);
    expect(guardCamera(fit.position, obstacles, orb)).toEqual(fit.position);
    for (const fov of [24, 34, 50]) {
      const o = orbKeepOut(orbHeightFor(4.2), fov);
      const edge: [number, number, number] = [o.x, o.y - o.r * 0.6, o.z + o.r * 0.8];
      expect(worstShare(edge, o, fov)).toBeLessThan(0.35);
    }
  });

  it("applies to focus moves, zoom-button steps and every Director_Mode shot", () => {
    const orb = orbKeepOut(ORB_HEIGHT);
    // Focus on the castle and zoom in by the button step down to the closest distance.
    let pose = focusPose(fit.position, [0, 0, 0], [0, 0, 0]);
    for (let i = 0; i < 12; i++) {
      const p = guardCamera(pose.position, obstacles, orb);
      expectClear(p, orb);
      const len = Math.hypot(p[0] - pose.target[0], p[1] - pose.target[1], p[2] - pose.target[2]);
      const next = Math.max(len * 0.8, MIN_CAMERA_DISTANCE) / len;
      pose = { target: pose.target, position: [pose.target[0] + (p[0] - pose.target[0]) * next, pose.target[1] + (p[1] - pose.target[1]) * next, pose.target[2] + (p[2] - pose.target[2]) * next] };
    }
    const shots = directorShots(view, fit.distance);
    const start = { position: fit.position, target: [0, 0, 0] as [number, number, number] };
    for (let t = 0; t < 22000; t += 250) {
      for (const reduced of [false, true]) {
        const frame = directorFrame(shots, start, t, reduced);
        expectClear(guardCamera(frame.pose.position, obstacles, orb), orb);
      }
    }
  });
});
