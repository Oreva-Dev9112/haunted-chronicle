import { describe, expect, it } from "vitest";
import fc from "fast-check";
import * as THREE from "three";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import { folderOf, layoutVillage } from "@core/layout";
import { deriveVillageDetails, edgeSegment, fencePose, type DetailDistrict } from "@core/scenery";
import type { Snapshot } from "@core/types";
import { castleNightTints, houseNightTints } from "../../src/web/scene/tint";
import { castlePlacement } from "../../src/web/scene/Houses";
import { FENCE_HEIGHT_SCALE, borderTransform, centreFenceParts } from "../../src/web/scene/WorldDetails";
import {
  CLOUD_LOOK,
  CLOUD_WRAP_MIN_SCALE,
  cloudFrameFor,
  cloudPlacement,
  cloudSlots,
  CLOUD_SHADOW_OPACITY,
  CLOUD_SHADOW_Y,
  GROUND_Y,
  cloudShadowSpot,
  groundArrays,
  type GroundTile,
} from "../../src/web/scene/sceneMath";
import { DAY } from "../../src/web/scene/Sky";
import { HEX_SIZE } from "../../src/web/scene/tiles";
import {
  CHIMNEY_TOPS,
  HOUSE_HEIGHT,
  SMOKE_CEILING,
  SMOKE_LIFE_S,
  SMOKE_REST_S,
  SMOKE_SIZE,
  chimneyEmitters,
  particleSlots,
  smokeFade,
  smokeState,
} from "../../src/web/scene/lifeMath";

// Task 23.12 bug fixes: cozy never tinted, soft cloud shadows, one continuous ground, small smoke,
// flat fences along their hex edges.

const PATHS = ["src/a.ts", "src/b.ts", "lib/c.ts", "lib/deep/d.ts", "e.ts"];
/** A troubled project: unticked tasks for a folder and for no path (dark Castle), failures, a secret. */
const troubled: Snapshot = {
  projectName: "p",
  files: PATHS.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [{ from: "src/b.ts", to: "src/a.ts" }],
  tasks: [
    { specName: "s", line: 1, text: "Edit src/a.ts", done: false, optional: false },
    { specName: "s", line: 2, text: "Write docs", done: false, optional: false },
  ],
  testFailures: [{ testFile: "src/a.ts", message: "boom", stackFrames: [{ path: "src/a.ts", line: 3 }] }],
  secretFindings: [{ path: "lib/c.ts", line: 4, pattern: "aws-key" }],
};
const cursedWorld = () => applyPromptSignal(deriveWorldState(troubled, null, { nowMs: 0 }).world, { nowMs: 1 }).world;

describe("Cozy view never shows cursed tints", () => {
  it("the troubled world really is dark and sick in the cursed view (so the cozy check means something)", () => {
    const w = cursedWorld();
    const cursed = cursedView(w, "p");
    expect(cursed.castle.dark).toBe(true);
    expect(castleNightTints(cursed, castlePlacement().tile).size).toBe(1);
    expect(houseNightTints(cursed).size).toBeGreaterThan(0);
  });

  it("tints are neutral for every house and the Castle in cozy, across view switches and any dawn value", () => {
    const w = cursedWorld();
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }), fc.double({ min: 0, max: 1, noNaN: true }), (switches, dawn) => {
        for (const cozy of [...switches, true]) {
          const view = cozy ? cozyView(w, "p") : cursedView(w, "p");
          if (!cozy) continue;
          expect(houseNightTints(view, dawn).size).toBe(0);
          expect(castleNightTints(view, castlePlacement().tile, dawn).size).toBe(0);
          expect(view.citizens.every((c) => (c.houseState ?? "normal") === "normal")).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("Cozy cloud shadows are soft ground blobs", () => {
  it("lie just above the grass, far below any roof, light, and follow the sun direction", () => {
    expect(CLOUD_SHADOW_OPACITY).toBeLessThanOrEqual(0.2);
    expect(CLOUD_SHADOW_Y).toBeGreaterThan(GROUND_Y);
    expect(CLOUD_SHADOW_Y).toBeLessThan(0.2);
    const s = cloudShadowSpot({ x: 0, y: 6, z: 0, scale: 1 }, DAY.sunPos);
    // Moving from the spot toward the sun by the height difference lands on the cloud.
    const k = (6 - CLOUD_SHADOW_Y) / DAY.sunPos[1];
    expect(s.x + DAY.sunPos[0] * k).toBeCloseTo(0, 9);
    expect(s.z + DAY.sunPos[2] * k).toBeCloseTo(0, 9);
    expect(s.rx).toBeGreaterThan(0);
    expect(cloudShadowSpot({ x: 0, y: 6, z: 0, scale: 0 }, DAY.sunPos).rx).toBe(0);
  });
});

describe("Ground is one continuous surface", () => {
  const tiles: GroundTile[] = [];
  for (let q = -3; q <= 3; q++) for (let r = -3; r <= 3; r++) if (Math.abs(q + r) <= 3) tiles.push({ tile: { q, r }, color: [(q + 3) / 6, (r + 3) / 6, 0.5] });
  const g = groundArrays(tiles, HEX_SIZE, GROUND_Y);
  const n = g.positions.length / 3;

  it("shares every hex corner between neighbouring tiles (no doubled vertices, no gaps)", () => {
    const keys = new Set<string>();
    for (let i = 0; i < n; i++) keys.add(`${Math.round(g.positions[i * 3]! * 1000)},${Math.round(g.positions[i * 3 + 2]! * 1000)}`);
    expect(keys.size).toBe(n);
    // A radius-3 hex of 37 tiles has 37 centres and 6 * 3^2 + 12 * 3 + 6 = 96 shared corners.
    expect(n).toBe(37 + 96);
    expect(g.indices.length).toBe(37 * 18);
  });

  it("is flat with every normal up and every triangle facing up", () => {
    for (let i = 0; i < n; i++) {
      expect(g.positions[i * 3 + 1]).toBeCloseTo(GROUND_Y, 6);
      expect([g.normals[i * 3], g.normals[i * 3 + 1], g.normals[i * 3 + 2]]).toEqual([0, 1, 0]);
    }
    const p = (i: number) => new THREE.Vector3(g.positions[i * 3], g.positions[i * 3 + 1], g.positions[i * 3 + 2]);
    for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b, c] = [p(g.indices[t]!), p(g.indices[t + 1]!), p(g.indices[t + 2]!)];
      expect(b.sub(a).cross(c.sub(a)).y).toBeGreaterThan(0);
    }
  });

  it("blends colours across edges: a shared corner carries the mean of its tiles' colours", () => {
    // The corner between tiles (0,0), (1,0) and (0,1)... any interior corner touches three tiles.
    const sums = new Map<number, { c: number[]; k: number }>();
    for (let t = 0; t < g.indices.length; t += 18) {
      const tile = tiles[t / 18]!;
      for (let j = 1; j < 18; j += 3) {
        const v = g.indices[t + j]!;
        const s = sums.get(v) ?? { c: [0, 0, 0], k: 0 };
        s.c = s.c.map((x, i) => x + tile.color[i]!);
        s.k += 1;
        sums.set(v, s);
      }
    }
    expect([...sums.values()].some((s) => s.k === 3)).toBe(true);
    for (const [v, s] of sums) for (let i = 0; i < 3; i++) expect(g.colors[v * 3 + i]).toBeCloseTo(s.c[i]! / s.k, 5);
  });
});

describe("Chimney smoke stays small and close to the chimney", () => {
  it("emitters sit on the measured chimney tops in world space", () => {
    const houses = Object.keys(CHIMNEY_TOPS).map((m, i) => ({ model: Number(m), tile: { q: i, r: -i }, seed: i * 7919 }));
    for (const e of chimneyEmitters(houses, "day")) {
      const h = houses.find((x) => x.seed === e.seed)!;
      const top = CHIMNEY_TOPS[h.model]!;
      const x = 2 * (h.tile.q + h.tile.r / 2);
      expect(e.x).toBeCloseTo(x + top[0], 6);
      expect(e.y - top[1]).toBeLessThan(0.06);
      expect(e.y - top[1]).toBeGreaterThan(-0.04);
    }
  });

  it("puffs rise about one house height, fade to 0 at the top, and never go above chimney + 1.2 house heights", () => {
    const e = { x: 1, y: 1.3, z: -2, seed: 42 };
    const slots = particleSlots([e], 5, 5, SMOKE_LIFE_S, SMOKE_REST_S);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 600, noNaN: true }), fc.integer({ min: 0, max: slots.length - 1 }), (t, k) => {
        const p = smokeState(slots[k]!, e, t);
        if (p.alpha <= 0) return;
        expect(p.y).toBeGreaterThanOrEqual(e.y);
        expect(p.y + p.size / 2).toBeLessThanOrEqual(e.y + SMOKE_CEILING);
        expect(Math.hypot(p.x - e.x, p.z - e.z)).toBeLessThan(0.5 * HOUSE_HEIGHT);
        expect(p.size).toBeLessThanOrEqual(SMOKE_SIZE[1]);
      }),
      { numRuns: 200 },
    );
    expect(smokeFade(0.999)).toBeLessThan(0.01);
    expect(smokeFade(1)).toBe(0);
  });
});

describe("Fences lie flat along their hex edges", () => {
  const FOLDERS = ["src/web", "src/server", "src/core", "tests", "docs"];
  const projects = fc
    .array(fc.tuple(fc.integer({ min: 0, max: FOLDERS.length - 1 }), fc.integer({ min: 0, max: 999 })), { minLength: 3, maxLength: 50 })
    .map((entries) => [...new Set(entries.map(([f, n]) => `${FOLDERS[f]}/file-${n}.ts`))]);
  function districtsFor(paths: readonly string[]): DetailDistrict[] {
    const layout = layoutVillage({ paths });
    const grouped = new Map<string, string[]>();
    for (const path of paths) grouped.set(folderOf(path), [...(grouped.get(folderOf(path)) ?? []), path]);
    return [...grouped].map(([id, list]) => ({ id, seedAnchor: layout.anchors.get(id)!, citizenTiles: list.map((p) => layout.tiles.get(p)!) }));
  }
  // The kit fence as measured from kit.glb (model 34): 0.1 thick at x = -1, 0.5 high, 1.155 long along z.
  const kitFence = [{ geometry: new THREE.BoxGeometry(0.1, 0.55, 2 / Math.sqrt(3)).translate(-1, 0.225, 0), material: new THREE.MeshBasicMaterial() }];
  const [fence] = centreFenceParts(kitFence);

  it("every piece is yaw-only, centred on its edge midpoint, along the edge, with its base on the ground", () => {
    fc.assert(
      fc.property(projects, (files) => {
        const { borders } = deriveVillageDetails(districtsFor(files));
        for (const b of borders) {
          const t = borderTransform(b);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rotation);
          const euler = new THREE.Euler().setFromQuaternion(q, "YXZ");
          expect(Math.abs(euler.x)).toBeLessThan(1e-9);
          expect(Math.abs(euler.z)).toBeLessThan(1e-9);
          const [a, c] = edgeSegment(b.tile, b.edge);
          expect(t.x).toBeCloseTo((a[0] + c[0]) / 2, 6);
          expect(t.z).toBeCloseTo((a[1] + c[1]) / 2, 6);
          expect(t.y).toBe(GROUND_Y);
          // Yaw matches the edge direction (mod pi): local +z maps onto the edge.
          const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
          const ex = c[0] - a[0];
          const ez = c[1] - a[1];
          const len = Math.hypot(ex, ez);
          expect(Math.abs(dir.x * ez - dir.z * ex) / len).toBeLessThan(1e-6);
          expect(fencePose(b).length).toBeCloseTo(2 / Math.sqrt(3), 6);
          // The transformed kit piece spans exactly the edge and stands on the ground.
          const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(t.scale, t.scaleY ?? t.scale, t.scale));
          const box = fence!.geometry.clone().applyMatrix4(m);
          box.computeBoundingBox();
          const bb = box.boundingBox!;
          expect(bb.min.y).toBeCloseTo(GROUND_Y, 6);
          expect(bb.max.y).toBeCloseTo(GROUND_Y + 0.55 * FENCE_HEIGHT_SCALE * t.scale, 6);
          for (const end of [a, c]) {
            expect(end[0]).toBeGreaterThanOrEqual(bb.min.x - 0.06);
            expect(end[0]).toBeLessThanOrEqual(bb.max.x + 0.06);
            expect(end[1]).toBeGreaterThanOrEqual(bb.min.z - 0.06);
            expect(end[1]).toBeLessThanOrEqual(bb.max.z + 0.06);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("clouds at the wrap (no dots in the sky)", () => {
  const frame = cloudFrameFor(40, 3);
  it("fade out before the wrap instead of shrinking to a point, and their shadow goes with them", () => {
    for (const look of [CLOUD_LOOK.white, CLOUD_LOOK.dark])
      for (const slot of cloudSlots())
        for (let t = 0; t < 400; t += 0.5) {
          const c = cloudPlacement(slot, look, t, 9, 1, frame);
          const full = look.size * slot.size;
          expect(c.fade).toBeGreaterThanOrEqual(0);
          expect(c.fade).toBeLessThanOrEqual(1);
          // A drawn cloud is never smaller than the wrap minimum of its full size.
          expect(c.scale).toBeGreaterThanOrEqual(CLOUD_WRAP_MIN_SCALE * full - 1e-9);
          if (c.fade === 0) expect(cloudShadowSpot(c, DAY.sunPos).rx).toBe(0);
        }
  });
});
