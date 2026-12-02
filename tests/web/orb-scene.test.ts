// Task 23.24: the orb's scene wiring: one reused beam mesh that stays out of the shadow and normal passes, the Cozy view
// dropping every orb command, the page's `focus` event, and the draw budget.
// **Validates: Requirements 16.13, 18.1**
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { Snapshot } from "@core/types";
import { BEAM_LOOKS, newOrbRig, parkOrb, placeBeam } from "../../src/web/scene/ChroniclerOrb";
import { BEAM_FOCUS, BEAM_HEAL, BEAM_NONE, BEAM_STARE, BEAM_TOMB, BEAM_ZAP, buildOrbCtx, orbStep } from "../../src/web/scene/orbDirector";
import { skipsNormalPass } from "../../src/web/scene/PostFx";
import { RENDER_CLASS_COUNT, renderClassOf } from "../../src/web/scene/renderClasses";
import { drawGroups } from "../../src/web/scene/drawBudget";
import { islandRadiusOf } from "../../src/web/scene/camera";
import { orbCommands, pushFocus, queuePush, resetOrbCommands } from "../../src/web/state/orbCommands";
import { ORB_PERCH, getOrbWatch, resetOrbWatch, setOrbPosition, startStare } from "../../src/web/state/orbWatch";
import { parseFocusEvent } from "../../src/web/state/useWorldStream";

const snap = (n: number): Snapshot => ({
  projectName: "p",
  files: Array.from({ length: n }, (_, i) => ({ path: `src/d${i % 4}/f${i}.ts` })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});
const world = applyPromptSignal(deriveWorldState(snap(40), null, { nowMs: 0 }).world, { nowMs: 1 }).world;
const cursed = cursedView(world, "p");
const cozy = cozyView(world, "p");
beforeEach(() => {
  resetOrbCommands(orbCommands);
  resetOrbWatch();
});

describe("the beam mesh", () => {
  const source = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "ChroniclerOrb.tsx"), "utf8");
  it("is one reused mesh: additive, transparent, no depth write and no shadow, so no pass but the main one draws it", () => {
    expect(source.match(/name="orb-beam"/g)).toHaveLength(1);
    expect(source).not.toMatch(/castShadow|receiveShadow/);
    expect(source).toMatch(/depthWrite: false/);
    expect(source).toMatch(/transparent: true/);
    expect(source).toMatch(/AdditiveBlending/);
    // The normal pass skips a transparent material without depth write; a plain mesh is render class 0 (never gets a shadow-depth material).
    expect(skipsNormalPass({ transparent: true, depthWrite: false })).toBe(true);
    const mesh = new THREE.Mesh();
    expect(mesh.castShadow).toBe(false);
    expect(renderClassOf(mesh as unknown as THREE.InstancedMesh)).toBeLessThan(RENDER_CLASS_COUNT);
    expect(renderClassOf(mesh as unknown as THREE.InstancedMesh)).toBe(0);
  });
  it("never creates objects per stare or frame: no `new` inside the frame helpers' hot path besides module scratch", () => {
    const drive = source.slice(source.indexOf("export function driveOrb"), source.indexOf("/** The orb is not shown"));
    expect(drive).not.toMatch(/\bnew\s+[A-Z]/);
    const place = source.slice(source.indexOf("export function placeBeam"), source.indexOf("/** The orb's per-frame working set"));
    expect(place).not.toMatch(/\bnew\s+[A-Z]/);
  });
  it("has a look for every beam kind: stare narrow and pale, zap red, heal gold, focus wide", () => {
    expect(BEAM_LOOKS[BEAM_STARE].bottom).toBeLessThan(0.2);
    expect(BEAM_LOOKS[BEAM_ZAP].color).toBe("#ff2b1c");
    expect(BEAM_LOOKS[BEAM_HEAL].color).toBe("#ffd479");
    expect(BEAM_LOOKS[BEAM_FOCUS].bottom).toBeGreaterThan(5 * BEAM_LOOKS[BEAM_STARE].bottom);
    expect(BEAM_LOOKS[BEAM_TOMB].opacity).toBeGreaterThan(0);
    expect(BEAM_LOOKS[BEAM_NONE].opacity).toBe(0);
  });
  it("placeBeam runs the mesh from the orb to the target", () => {
    const mesh = new THREE.Mesh();
    placeBeam(mesh, 1, 5, 2, 1, 0, 2);
    const top = new THREE.Vector3(0, 1, 0).applyMatrix4(mesh.matrix);
    const bottom = new THREE.Vector3(0, 0, 0).applyMatrix4(mesh.matrix);
    expect(bottom.toArray()).toEqual([1, 5, 2]);
    expect(top.x).toBeCloseTo(1, 6);
    expect(top.y).toBeCloseTo(0, 6);
    expect(top.z).toBeCloseTo(2, 6);
  });
});

describe("Cozy never shows the orb", () => {
  it("parkOrb puts the orb back at the perch and drops every queued command, including a focus", () => {
    const ctx = buildOrbCtx({ citizens: cursed.citizens, tombstones: [], radius: islandRadiusOf(cursed) });
    const rig = newOrbRig(ctx);
    pushFocus(cursed.citizens[0]!.path, 0);
    queuePush(orbCommands.heal, cursed.citizens[1]!.path);
    queuePush(orbCommands.sick, cursed.citizens[2]!.path);
    setOrbPosition(3, 4, 5);
    startStare(cursed.citizens[0]!.path, 0);
    parkOrb(rig);
    expect(orbCommands.focusPath).toBe("");
    expect(orbCommands.heal.n + orbCommands.sick.n + orbCommands.tomb.n).toBe(0);
    expect(getOrbWatch()).toMatchObject({ x: ORB_PERCH.x, y: ORB_PERCH.y, z: ORB_PERCH.z, starePath: "" });
  });
  it("the Cozy view has no orb flag, so the component renders nothing and parks every frame", () => {
    expect(cozy.chronicler).toBe(false);
    expect(cursed.chronicler).toBe(true);
    const source = readFileSync(join(__dirname, "..", "..", "src", "web", "scene", "ChroniclerOrb.tsx"), "utf8");
    expect(source).toMatch(/if \(shown\) driveOrb\([^\n]*\);\s*\n\s*else parkOrb\(r\)/);
    expect(source).toMatch(/if \(!shown\) return null;/);
  });
  it("a park after a stare leaves the first frame back in the cursed view starting from the perch", () => {
    const ctx = buildOrbCtx({ citizens: cursed.citizens, tombstones: [], radius: islandRadiusOf(cursed) });
    const rig = newOrbRig(ctx);
    orbStep(rig.state, orbCommands, 5000, ctx, rig.out);
    orbStep(rig.state, orbCommands, 9000, ctx, rig.out);
    parkOrb(rig);
    orbStep(rig.state, orbCommands, 20_000, ctx, rig.out);
    expect(Math.hypot(rig.out.x - ORB_PERCH.x, rig.out.y - ORB_PERCH.y, rig.out.z - ORB_PERCH.z)).toBeLessThan(0.01);
  });
});

describe("the page's focus event", () => {
  it("parses a path and rejects anything else", () => {
    expect(parseFocusEvent('{"path":"src/a.ts","atMs":1}')).toBe("src/a.ts");
    for (const bad of ["", "nope", "{}", '{"path":""}', '{"path":3}', JSON.stringify({ path: "x".repeat(513) })]) expect(parseFocusEvent(bad), bad).toBeNull();
  });
  it("is wired to useWorldStream as a separate listener from `world`", () => {
    const src = readFileSync(join(__dirname, "..", "..", "src", "web", "state", "useWorldStream.ts"), "utf8");
    expect(src).toMatch(/addEventListener\("focus"/);
    expect(src).toMatch(/addEventListener\("world"/);
  });
});

describe("draw budget", () => {
  const partsOf = () => 1;
  it("counts the one beam mesh on the tiers that draw beams and none on Low and Off", () => {
    const beam = (tier: "high" | "medium" | "low" | "off") => drawGroups(cursed, partsOf, tier).find((g) => g.name === "chronicler-beam");
    expect(beam("high")).toMatchObject({ calls: 1, shadow: false, normal: false });
    expect(beam("medium")?.calls).toBe(1);
    expect(beam("low")).toBeUndefined();
    expect(beam("off")).toBeUndefined();
    expect(drawGroups(cozy, partsOf, "high").some((g) => g.name === "chronicler-beam")).toBe(false);
  });
});
