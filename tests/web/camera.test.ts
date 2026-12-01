import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView } from "@core/view";
import { KIT } from "@core/kit";
import { WATER_RING_WIDTH, islandRadiusFor } from "@core/scenery";
import type { Snapshot } from "@core/types";
import {
  CAMERA_NEAR,
  FOCUS_DISTANCE,
  MAX_POLAR_ANGLE,
  MIN_CAMERA_DISTANCE,
  MIN_CAMERA_HEIGHT,
  REFERENCE_FOV,
  TITLE_BOTTOM_PX,
  cameraObstacles,
  defaultFraming,
  fitCamera,
  focusPose,
  keepCameraClear,
  screenY,
} from "../../src/web/scene/camera";
import { directorShots, orbitPose } from "../../src/web/scene/director";
import { MODEL_HEIGHT, footprintOf, heightOf } from "../../src/web/scene/walking";
import { fogRange, REFERENCE_DISTANCE } from "../../src/web/scene/Sky";

describe("god-view camera", () => {
  it("is exactly the prototype camera at island radius 9", () => {
    const f = fitCamera(9, 34, 1.78);
    expect(f.position[0]).toBeCloseTo(0);
    expect(f.position[1]).toBeCloseTo(30);
    expect(f.position[2]).toBeCloseTo(27);
  });

  it("scales the distance with island size and keeps the direction", () => {
    const a = fitCamera(9, 34, 1.78);
    const b = fitCamera(18, 34, 1.78);
    expect(b.distance).toBeCloseTo(a.distance * 2);
    expect(b.position[1] / b.position[2]).toBeCloseTo(a.position[1] / a.position[2]);
  });

  it("scales fog from the prototype 42 to 100 with the camera distance", () => {
    expect(fogRange(REFERENCE_DISTANCE)).toEqual([42, 100]);
    const [n, f] = fogRange(REFERENCE_DISTANCE * 2);
    expect([Math.round(n), Math.round(f)]).toEqual([84, 200]);
  });
});

describe("default framing and the title", () => {
  const windows = [
    [1600, 900],
    [1280, 720],
    [1024, 768],
    [1200, 900],
    [768, 1024],
    [768, 900],
  ] as const;
  for (const files of [3, 12, 24, 60, 180, 500]) {
    for (const [w, h] of windows) {
      it(`puts the castle top below the title box (${files} files, ${w}x${h})`, () => {
        const radius = islandRadiusFor(files, 0) + WATER_RING_WIDTH - 0.5;
        const f = defaultFraming(radius, REFERENCE_FOV, w / h, h);
        const top = screenY(f.position, f.target, [0, heightOf(KIT.CASTLE), 0], REFERENCE_FOV, h);
        expect(top).toBeGreaterThan(TITLE_BOTTOM_PX);
        // The castle stays on screen, in the upper part, and the slide stays small next to the distance.
        expect(screenY(f.position, f.target, [0, 0, 0], REFERENCE_FOV, h)).toBeLessThan(h * 0.8);
        expect(Math.abs(f.target[2])).toBeLessThanOrEqual(f.distance * 0.25);
        // The camera keeps the fitted direction and distance from its target.
        const d = Math.hypot(f.position[0] - f.target[0], f.position[1] - f.target[1], f.position[2] - f.target[2]);
        expect(d).toBeCloseTo(f.distance, 6);
      });
    }
  }

  it("leaves the prototype framing alone where the castle already clears the title", () => {
    const f = defaultFraming(9, 34, 1.78, 900);
    expect(f.target).toEqual([0, 0, -0]);
    expect(f.position[1]).toBeCloseTo(30);
  });
});

describe("near limits", () => {
  it("keep the camera outside the tallest model and above the ground at the closest orbit", () => {
    const tallest = Math.max(...Object.values(MODEL_HEIGHT));
    expect(tallest).toBe(heightOf(KIT.CASTLE));
    expect(MIN_CAMERA_DISTANCE).toBeGreaterThan(Math.hypot(heightOf(KIT.CASTLE), footprintOf(KIT.CASTLE)) + CAMERA_NEAR);
    expect(MIN_CAMERA_DISTANCE).toBeGreaterThan(Math.hypot(heightOf(KIT.WATCHTOWER), footprintOf(KIT.WATCHTOWER)) + CAMERA_NEAR);
    // Lowest orbit (max polar angle) at the closest distance is still well above the grass.
    expect(MIN_CAMERA_DISTANCE * Math.cos(MAX_POLAR_ANGLE)).toBeGreaterThan(CAMERA_NEAR);
    expect(MAX_POLAR_ANGLE).toBeLessThan(Math.PI / 2);
  });

  it("lift a camera out of any model and above the ground, and leave a clear camera alone", () => {
    const obstacles = cameraObstacles([]);
    expect(keepCameraClear([0, 2, 0.5], obstacles)[1]).toBeGreaterThan(heightOf(KIT.CASTLE) + CAMERA_NEAR);
    expect(keepCameraClear([20, -3, 4], obstacles)[1]).toBe(MIN_CAMERA_HEIGHT);
    expect(keepCameraClear([20, 5, 4], obstacles)).toEqual([20, 5, 4]);
  });

  it("apply to focus glides and every Director_Mode shot", () => {
    const snapshot: Snapshot = {
      projectName: "p",
      files: Array.from({ length: 40 }, (_, i) => ({ path: `src/${["tests", "a", "b"][i % 3]}/f${i}.ts` })),
      omittedFileCount: 0,
      importEdges: [],
      tasks: [],
      testFailures: [],
      secretFindings: [],
    };
    const view = cozyView(deriveWorldState(snapshot, null, { nowMs: 0 }).world);
    const obstacles = cameraObstacles(view.citizens);
    const dist = (p: { position: number[]; target: number[] }) => Math.hypot(...p.position.map((v, i) => v - p.target[i]!));
    for (const fitDistance of [2, 8, 40]) {
      for (const s of directorShots(view, fitDistance)) {
        expect(dist(s.pose)).toBeGreaterThanOrEqual(MIN_CAMERA_DISTANCE - 1e-9);
        expect(keepCameraClear(s.pose.position, obstacles)).toEqual(s.pose.position);
      }
    }
    expect(dist(orbitPose([0, 0, 0], 1, 0, 0.5))).toBeCloseTo(MIN_CAMERA_DISTANCE, 9);
    expect(dist(focusPose([0, 30, 27], [0, 0, 0], [3, 0, 3], 1))).toBeCloseTo(MIN_CAMERA_DISTANCE, 9);
    expect(dist(focusPose([0, 30, 27], [0, 0, 0], [3, 0, 3]))).toBeCloseTo(FOCUS_DISTANCE, 9);
  });
});
