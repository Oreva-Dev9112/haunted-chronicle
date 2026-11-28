import { describe, expect, it } from "vitest";
import { fitCamera } from "../../src/web/scene/camera";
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
