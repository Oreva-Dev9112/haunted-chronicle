// Task 23.23: cartoon citizens and expressions (web layer only).
// **Validates: Requirements 6.3, 7.10, 10.12, 18.1**
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView, type CitizenView, type Expression } from "@core/view";
import type { Snapshot } from "@core/types";
import {
  FLINCH_HOP,
  FLINCH_MS,
  FLINCH_SHRINK,
  FLINCH_STAGGER_MS,
  GLANCE_RADIUS,
  INK_COLOR,
  INK_OUT_LUMA,
  OUTLINE_MAX_PX,
  OUTLINE_MIN_PX,
  OUTLINE_PX,
  RIM_PERIOD_MS,
  TREMBLE_SHARE,
  citizenExpression,
  clampOutlinePx,
  flinchAt,
  flinchStaggerMs,
  glanceUpWeight,
  holdBegin,
  holdEnd,
  inkMarkLuma,
  latestStrikeAge,
  newFlinch,
  newStareHold,
  outlinePush,
  outlineScreenPx,
  outlineWorldWidth,
  rimPulse,
  trembleAt,
} from "../../src/web/scene/cartoon";
import { OUTLINE_MATERIAL_PARAMS, OUTLINE_RENDER_ORDER, bodyColor, citizenBodyColor } from "../../src/web/scene/Citizen";
import { ATLAS_CELL_UV, cellUvOffset, expressionCell, FACE_EXPRESSIONS } from "../../src/web/scene/faceAtlas";
import { FACE_LAYOUT, INK_LUMA, faceShade, luma } from "../../src/web/scene/faceLayout";
import { skipsNormalPass } from "../../src/web/scene/PostFx";
import { renderClassOf } from "../../src/web/scene/renderClasses";
import { drawCallBudget, drawGroups } from "../../src/web/scene/drawBudget";
import { SICK_SPEED_FACTOR, WALK_SPEED_MAX, WALK_SPEED_MIN, createCrowd } from "../../src/web/scene/walking";
import { ORB_PERCH, endStare, getOrbWatch, resetOrbWatch, setOrbPosition, stareActive, startStare } from "../../src/web/state/orbWatch";
import { allocatedBytes } from "./alloc-meter";

const face = (kind: "sick" | "happy", expression: Expression): Pick<CitizenView, "face" | "expression"> => ({ face: kind, expression });
const district = { dark: true, redGlow: true };

describe("citizenExpression", () => {
  it("cozy is always a smile, whatever the citizen's or the district's real state", () => {
    fc.assert(
      fc.property(fc.constantFrom<"sick" | "happy">("sick", "happy"), fc.constantFrom<Expression>(...FACE_EXPRESSIONS), fc.boolean(), fc.boolean(), (kind, e, dark, red) => {
        expect(citizenExpression("cozy", face(kind, e), { dark, redGlow: red })).toBe("happy");
        expect(citizenExpression("cozy", face(kind, e), undefined)).toBe("happy");
      }),
      { numRuns: 100 },
    );
  });
  it("cursed: sick citizens look sick, every healthy citizen is scared, in any district", () => {
    fc.assert(
      fc.property(fc.constantFrom<Expression>(...FACE_EXPRESSIONS), fc.boolean(), fc.boolean(), (e, dark, red) => {
        const d = { dark, redGlow: red };
        expect(citizenExpression("cursed", face("sick", e), d)).toBe("sick");
        expect(citizenExpression("cursed", face("happy", "sick"), d)).toBe("sick");
        for (const healthy of ["happy", "scared", "praying"] as const) expect(citizenExpression("cursed", face("happy", healthy), d)).toBe("scared");
      }),
      { numRuns: 100 },
    );
    expect(citizenExpression("cursed", face("happy", "praying"), undefined)).toBe("scared");
  });
  it("once finished the village smiles again", () => {
    expect(citizenExpression("cursed", face("happy", "happy"), district, true)).toBe("happy");
  });
  it("drawn from the real views: the cozy view of a sick village still shows only smiles", () => {
    const files = Array.from({ length: 12 }, (_, i) => ({ path: `src/a/f${i}.ts` }));
    const snap: Snapshot = { projectName: "p", files, omittedFileCount: 0, importEdges: [], tasks: [], testFailures: [{ testFile: "src/a/f1.ts", message: "x", stackFrames: [] }], secretFindings: [] };
    const world = applyPromptSignal(deriveWorldState(snap, null, { nowMs: 0 }).world, { nowMs: 1 }).world;
    const cozy = cozyView(world, "p");
    const cursed = cursedView(world, "p");
    expect(cozy.citizens.every((c) => citizenExpression(cozy.mode, c, cozy.districts.find((d) => d.id === c.districtId)) === "happy")).toBe(true);
    const kinds = new Set(cursed.citizens.map((c) => citizenExpression(cursed.mode, c, cursed.districts.find((d) => d.id === c.districtId))));
    expect(kinds).toEqual(new Set(["sick", "scared"]));
  });
});

describe("expression atlas", () => {
  it("has a cell for the smile, the scared face and the sick face, UVs inside 0..1 and on cell edges", () => {
    const seen = new Set<number>();
    for (const e of ["happy", "scared", "sick"] as const) {
      seen.add(expressionCell(e));
      const o = cellUvOffset(e, { u: 0, v: 0 });
      expect(o.u).toBeGreaterThanOrEqual(0);
      expect(o.v).toBeGreaterThanOrEqual(0);
      expect(o.u + ATLAS_CELL_UV).toBeLessThanOrEqual(1 + 1e-9);
      expect(o.v + ATLAS_CELL_UV).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(seen.size).toBe(3);
  });
  it("the eyes are ovals taller than wide and the marks (with the glance-up shift) stay inside the cell", () => {
    expect(FACE_LAYOUT.eyeHalfHeight).toBeGreaterThan(FACE_LAYOUT.eyeRadius);
    const top = FACE_LAYOUT.eyeY + FACE_LAYOUT.eyeHalfHeight * 1.12 + 0.25 + 0.06; // scared eye and the sweat drop above it
    expect(top + 0.05).toBeLessThan(0.5);
  });
});

describe("ink outline", () => {
  const fovs = [30, 40, 50, 60];
  it("stays within 3 to 6 px across zoom distances, fields of view and viewport heights (it is about 4.5; task 23.27: was 1.5 to 3.5, about 2.5)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 2, max: 400, noNaN: true }),
        fc.constantFrom(...fovs),
        fc.integer({ min: 300, max: 2400 }),
        (distance, fov, height) => {
          const w = outlineWorldWidth(distance, fov, height);
          const px = outlineScreenPx(w, distance, fov, height);
          expect(px).toBeGreaterThanOrEqual(OUTLINE_MIN_PX);
          expect(px).toBeLessThanOrEqual(OUTLINE_MAX_PX);
          expect(px).toBeCloseTo(OUTLINE_PX, 6);
          // A wild request is held to the range too.
          const wild = outlineScreenPx(outlineWorldWidth(distance, fov, height, 40), distance, fov, height);
          expect(wild).toBeLessThanOrEqual(OUTLINE_MAX_PX + 1e-9);
          expect(outlineScreenPx(outlineWorldWidth(distance, fov, height, 0.1), distance, fov, height)).toBeGreaterThanOrEqual(OUTLINE_MIN_PX - 1e-9);
        },
      ),
      { numRuns: 100 },
    );
    expect(clampOutlinePx(Number.NaN)).toBe(OUTLINE_PX);
  });
  it("grows with distance (world width), and a tiny or hidden body gets no dot", () => {
    expect(outlineWorldWidth(40, 45, 768)).toBeGreaterThan(outlineWorldWidth(10, 45, 768));
    expect(outlinePush(1, 0.2)).toBeLessThan(0.2);
    expect(outlinePush(1, 1e-4)).toBeLessThan(1e-4);
  });
  it("is near-black, unlit, unfogged and not tone mapped, so it stays fully dark at night", () => {
    const c = new THREE.Color(INK_COLOR);
    expect(luma(c.r, c.g, c.b)).toBeLessThan(0.01);
    expect(INK_OUT_LUMA).toBeCloseTo(luma(c.r, c.g, c.b), 3);
    expect(OUTLINE_MATERIAL_PARAMS).toMatchObject({ fog: false, toneMapped: false, side: THREE.BackSide, depthWrite: false });
    const m = new THREE.MeshBasicMaterial(OUTLINE_MATERIAL_PARAMS);
    expect(m.fog).toBe(false);
    expect(m.toneMapped).toBe(false);
    // Not a lit material: nothing a night light or the pale fog can lift.
    expect((m as unknown as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial).toBeUndefined();
  });
  it("is exactly one instanced draw in render class 1, left out of the normal pass, the shadow pass and the other outlines", () => {
    const m = new THREE.MeshBasicMaterial(OUTLINE_MATERIAL_PARAMS);
    const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), m, 3);
    expect(renderClassOf(mesh as unknown as { isInstancedMesh: boolean })).toBe(1);
    expect(skipsNormalPass(m)).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(OUTLINE_RENDER_ORDER).toBeLessThan(0);
    const src = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "Citizen.tsx"), "utf8");
    const jsx = src.slice(src.indexOf('name="citizen-outline"') - 200, src.indexOf('name="citizen-outline"') + 400);
    expect(jsx).toContain("userData={NO_HULL}"); // the low tier's hull code skips it (and the bodies)
    expect(src.match(/name="citizen-outline"/g)).toHaveLength(1);
    expect(src).toContain("o.instanceMatrix = b.instanceMatrix"); // the bodies' own matrices: no copy, no extra upload
    const hull = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "PostFx.tsx"), "utf8");
    expect(hull).toContain("mesh.userData.noHull");
  });
});

describe("face ink at night", () => {
  it("eye and mouth ink keeps its own dark colour under any light, day or night (faceShade's lift and caps never touch it)", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 30, noNaN: true }), fc.boolean(), fc.double({ min: 0.05, max: 1, noNaN: true }), (light, night, body) => {
        expect(inkMarkLuma(light, night)).toBe(INK_OUT_LUMA);
        expect(inkMarkLuma(light, night)).toBeLessThan(0.01);
        // faceShade scales the mark by the light; the ink is painted past it.
        expect(faceShade(body, INK_LUMA, light, night).face).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 },
    );
    expect(INK_LUMA).toBe(INK_OUT_LUMA);
  });
  it("the face shader paints ink after lighting and keeps fog off it", () => {
    const src = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "Citizen.tsx"), "utf8");
    expect(src).toContain("mix( outgoingLight, vec3( 0.0070, 0.0052, 0.0103 ), faceInk )");
    expect(src).toContain("fogFactor * ( 1.0 - faceInk )");
  });
});

describe("flinch at a strike", () => {
  const f = newFlinch();
  it("starts at the strike, lasts about 250 ms and stays bounded", () => {
    expect(FLINCH_MS).toBe(250);
    flinchAt(0, false, f);
    expect(f).toEqual({ hop: 0, shrink: 0 });
    flinchAt(FLINCH_MS / 2, false, f);
    expect(f.hop).toBeCloseTo(1, 9);
    expect(f.shrink).toBeCloseTo(FLINCH_SHRINK, 9);
    flinchAt(FLINCH_MS, false, f);
    expect(f).toEqual({ hop: 0, shrink: 0 });
    flinchAt(-5, false, f);
    expect(f).toEqual({ hop: 0, shrink: 0 });
    fc.assert(
      fc.property(fc.double({ min: -100, max: 600, noNaN: true }), (age) => {
        flinchAt(age, false, f);
        expect(f.hop).toBeGreaterThanOrEqual(0);
        expect(f.hop).toBeLessThanOrEqual(1);
        expect(f.shrink).toBeGreaterThanOrEqual(0);
        expect(f.shrink).toBeLessThanOrEqual(FLINCH_SHRINK);
        if (age >= FLINCH_MS) expect(f.hop).toBe(0);
      }),
      { numRuns: 100 },
    );
    expect(FLINCH_HOP).toBeLessThanOrEqual(0.35); // a small hop: a third of the body radius at most
  });
  it("is zero under reduced motion", () => {
    for (const age of [1, 60, 125, 200]) {
      flinchAt(age, true, f);
      expect(f).toEqual({ hop: 0, shrink: 0 });
    }
  });
  it("staggers citizens by at most 72 ms, and finds the latest strike that has flashed", () => {
    for (let i = 0; i < 500; i++) {
      expect(flinchStaggerMs(i)).toBeGreaterThanOrEqual(0);
      expect(flinchStaggerMs(i)).toBeLessThanOrEqual(FLINCH_STAGGER_MS);
    }
    expect(latestStrikeAge([], 1000)).toBe(Infinity);
    expect(latestStrikeAge([{ flashAt: [100] }, { flashAt: [900] }, { flashAt: [1500] }], 1000)).toBe(100);
    expect(latestStrikeAge([{ flashAt: [1500] }], 1000)).toBe(Infinity); // not flashed yet
  });
});

describe("stare: freeze and tremble", () => {
  /** One fake crowd step: everyone advances their own clock and walks along x. */
  const advance = (c: ReturnType<typeof createCrowd>): void => {
    for (let i = 0; i < c.n; i++) {
      c.clock[i] = c.clock[i]! + 16;
      c.x[i] = c.x[i]! + 0.01;
      c.rate[i] = 1;
    }
  };
  it("the stared-at citizen's clock and spot hold while the stare lasts, then resume", () => {
    const c = createCrowd([1, 2, 3], 0);
    const h = newStareHold();
    for (let f = 0; f < 5; f++) advance(c);
    const before = { clock: c.clock[1]!, x: c.x[1]! };
    for (let f = 0; f < 60; f++) {
      holdBegin(h, c, 1);
      advance(c);
      holdEnd(h, c);
    }
    expect(c.clock[1]).toBe(before.clock);
    expect(c.x[1]).toBe(before.x);
    expect(c.rate[1]).toBe(0);
    expect(c.clock[0]).toBeGreaterThan(before.clock + 900); // the others kept walking
    for (let f = 0; f < 5; f++) {
      holdBegin(h, c, -1);
      advance(c);
      holdEnd(h, c);
    }
    expect(c.clock[1]).toBe(before.clock + 5 * 16);
    expect(c.x[1]).toBeGreaterThan(before.x);
  });
  it("trembles by at most 12% of the body radius, differently per citizen, and not at all under reduced motion", () => {
    const out = { x: 0, z: 0 };
    let moved = false;
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e6, noNaN: true }), fc.integer({ min: 0, max: 400 }), fc.double({ min: 0.05, max: 0.3, noNaN: true }), (t, i, r) => {
        trembleAt(t, i, r, false, out);
        expect(Math.abs(out.x)).toBeLessThanOrEqual(TREMBLE_SHARE * r + 1e-12);
        expect(Math.abs(out.z)).toBeLessThanOrEqual(TREMBLE_SHARE * r + 1e-12);
        if (Math.abs(out.x) > 1e-4) moved = true;
        trembleAt(t, i, r, true, out);
        expect(out).toEqual({ x: 0, z: 0 });
      }),
      { numRuns: 100 },
    );
    expect(moved).toBe(true);
  });
});

describe("glance up at the orb", () => {
  it("citizens within the radius of the orb's ground point look up, the others do not", () => {
    expect(glanceUpWeight(0, 0)).toBe(1);
    expect(glanceUpWeight(GLANCE_RADIUS, 0)).toBe(0);
    expect(glanceUpWeight(5, 5)).toBe(0);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 8, noNaN: true }), fc.double({ min: 0, max: Math.PI * 2, noNaN: true }), (d, a) => {
        const w = glanceUpWeight(Math.cos(a) * d, Math.sin(a) * d);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
        if (d >= GLANCE_RADIUS) expect(w).toBe(0);
        else expect(w).toBeGreaterThan(0);
        expect(glanceUpWeight(Math.cos(a) * (d + 0.1), Math.sin(a) * (d + 0.1))).toBeLessThanOrEqual(w + 1e-12);
      }),
      { numRuns: 100 },
    );
  });
});

describe("orbWatch store (for task 23.24)", () => {
  afterEach(resetOrbWatch);
  it("starts at the perch with no stare, and its writers update the shared object and the version", () => {
    resetOrbWatch();
    const w = getOrbWatch();
    expect([w.x, w.y, w.z]).toEqual([ORB_PERCH.x, ORB_PERCH.y, ORB_PERCH.z]);
    expect(w.starePath).toBe("");
    expect(stareActive(0)).toBe(false);
    const v = w.version;
    setOrbPosition(3, 4, 5);
    expect([w.x, w.y, w.z]).toEqual([3, 4, 5]);
    startStare("src/a.ts", 1000, 2500);
    expect(stareActive(999)).toBe(false);
    expect(stareActive(1000)).toBe(true);
    expect(stareActive(3499)).toBe(true);
    expect(stareActive(3500)).toBe(false); // ends by itself
    expect(w.starePath).toBe("src/a.ts");
    endStare();
    expect(w.starePath).toBe("");
    expect(w.version).toBeGreaterThan(v);
    resetOrbWatch();
    expect(w.x).toBe(ORB_PERCH.x);
  });
});

describe("sick look", () => {
  it("the body is a green-grey, less saturated than a healthy pastel, never red", () => {
    for (let seed = 0; seed < 60; seed++) {
      const sick = citizenBodyColor({ seed, redTint: true }, new THREE.Color());
      const well = citizenBodyColor({ seed, redTint: false }, new THREE.Color());
      expect(sick.g).toBeGreaterThan(sick.r * 0.9);
      expect(sick.g).toBeGreaterThan(sick.b);
      const s = { h: 0, s: 0, l: 0 };
      const w = { h: 0, s: 0, l: 0 };
      sick.getHSL(s);
      well.getHSL(w);
      expect(s.s).toBeLessThan(0.4);
      expect(s.s).toBeLessThan(w.s);
      expect(s.h).toBeGreaterThan(0.15);
      expect(s.h).toBeLessThan(0.5);
    }
    expect(bodyColor(1).saturation).toBe(55);
  });
  it("the rim pulses slowly (about 1.5 s), faintly, and is fixed under reduced motion", () => {
    expect(RIM_PERIOD_MS).toBe(1500);
    const vals = Array.from({ length: 300 }, (_, i) => rimPulse(i * 10, false));
    expect(Math.min(...vals)).toBeGreaterThanOrEqual(0.3);
    expect(Math.max(...vals)).toBeLessThanOrEqual(1);
    expect(rimPulse(0, false)).toBeCloseTo(rimPulse(RIM_PERIOD_MS, false), 9);
    expect(new Set([0, 400, 777, 2500].map((t) => rimPulse(t, true))).size).toBe(1);
  });
  it("limps slowly: well under a healthy citizen's slowest walk", () => {
    expect(SICK_SPEED_FACTOR * WALK_SPEED_MAX).toBeLessThan(WALK_SPEED_MIN);
    expect(SICK_SPEED_FACTOR * WALK_SPEED_MAX).toBeLessThanOrEqual(0.2);
  });
});

describe("face patch size (baseline updated on purpose)", () => {
  it("is 1.4 rad, up from 1.092 (task 23.16) and 0.84 before it, and covers the middle of the ball", () => {
    expect(FACE_LAYOUT.angularSize).toBe(1.4);
    expect(FACE_LAYOUT.angularSize / 1.092).toBeGreaterThan(1.25);
    expect(FACE_LAYOUT.angularSize / 0.84).toBeGreaterThan(1.6);
  });
});

describe("draw calls and allocation", () => {
  const files = Array.from({ length: 250 }, (_, i) => ({ path: `src/d${i % 10}/f${i}.ts` }));
  const snap: Snapshot = { projectName: "p", files, omittedFileCount: 0, importEdges: [], tasks: [], testFailures: [{ testFile: "src/d1/f1.ts", message: "x", stackFrames: [] }], secretFindings: [] };
  const world = applyPromptSignal(deriveWorldState(snap, null, { nowMs: 0 }).world, { nowMs: 1 }).world;
  const cursed = cursedView(world, "p");
  it("the outline is one draw, counted in the main pass only, and the village stays at 200 or fewer on High", () => {
    const groups = drawGroups(cursed, () => 1);
    const o = groups.filter((g) => g.name === "citizen-outline");
    expect(o.map((g) => [g.calls, g.shadow, g.normal])).toEqual([[1, false, false]]);
    const b = drawCallBudget(cursed, "high", () => 1);
    expect(b.main).toBeGreaterThan(0);
    expect(b.total).toBeLessThanOrEqual(200);
    // The low tier's generic hulls no longer add one for the bodies (they have the ink outline).
    expect(drawCallBudget(cursed, "low", () => 1).hulls).toBe(drawCallBudget(cursed, "low", () => 1).groups.filter((g) => g.normal && g.name !== "citizen-faces" && g.name !== "citizen-bodies").reduce((n, g) => n + g.calls, 0));
  });
  it("the per-frame helpers allocate (almost) nothing", async () => {
    const f = newFlinch();
    const t = { x: 0, z: 0 };
    const crowd = createCrowd([1, 2, 3], 0);
    const h = newStareHold();
    const strikes = [{ flashAt: [100, 340] }, { flashAt: [900] }];
    let sink = 0;
    const call = (i: number): void => {
      flinchAt(i % 300, false, f);
      trembleAt(i, i % 50, 0.1, false, t);
      holdBegin(h, crowd, i % 3 === 0 ? -1 : 1);
      holdEnd(h, crowd);
      sink += f.hop + t.x + glanceUpWeight(i % 5, 1) + latestStrikeAge(strikes, i) + rimPulse(i, false);
    };
    for (let i = 0; i < 30_000; i++) call(i);
    const bytes = await allocatedBytes(() => {
      for (let i = 0; i < 3000; i++) call(i);
    }, 512);
    expect(bytes / 3000).toBeLessThan(250);
    expect(sink).not.toBeNaN();
  }, 60_000);
});
