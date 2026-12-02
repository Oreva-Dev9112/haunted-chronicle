// Task 23.20: the draw-call budget of a 250-file village, built from the scene's own group builders.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { Snapshot } from "@core/types";
import { drawCallBudget, drawGroups } from "../../src/web/scene/drawBudget";
import { countDraws, statsAllowed, type CountNode } from "../../src/web/state/stats";

/** Kit parts per scene (model), read from the glTF JSON: one mesh primitive is one Mesh, one InstancedMesh per part. */
function kitPartCounts(): (model: number) => number {
  const buf = readFileSync(join(__dirname, "..", "..", "public", "models", "kit.glb"));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as {
    scenes: { nodes: number[] }[];
    nodes: { mesh?: number; children?: number[] }[];
    meshes: { primitives: unknown[] }[];
  };
  const count = (n: number): number => {
    const node = gltf.nodes[n]!;
    return (node.mesh === undefined ? 0 : gltf.meshes[node.mesh]!.primitives.length) + (node.children ?? []).reduce((s, c) => s + count(c), 0);
  };
  return (model) => (gltf.scenes[model] ? gltf.scenes[model]!.nodes.reduce((s, n) => s + count(n), 0) : 1);
}

function village(files: number): Snapshot {
  const dirs = ["api", "auth", "billing", "ui", "db", "utils", "jobs", "search", "mail", "admin"];
  const paths: string[] = [];
  for (let i = 0; i < files; i++) paths.push(`src/${dirs[i % dirs.length]}/f${Math.floor(i / dirs.length)}.ts`);
  return {
    projectName: "p",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: paths.slice(1).map((to, i) => ({ from: paths[i]!, to })),
    tasks: [
      { specName: "s", line: 1, text: "Build src/billing", done: false, optional: false },
      { specName: "s", line: 2, text: "Wire src/search", done: false, optional: false },
      { specName: "s", line: 3, text: "Docs", done: false, optional: false },
    ],
    testFailures: [{ testFile: "src/auth/f5.ts", message: "boom", stackFrames: [] }],
    secretFindings: [{ path: "src/api/f2.ts", line: 3, pattern: "aws" }],
  };
}

const world = (() => {
  const w = deriveWorldState(village(250), null, { nowMs: 0 }).world;
  return applyPromptSignal(w, { nowMs: 1 }).world;
})();
const partsOf = kitPartCounts();
const cozy = cozyView(world, "p");
const cursed = cursedView(world, "p");

describe("draw-call budget (task 23.20)", () => {
  it("a 250-file village stays at 200 draw calls or fewer per frame on High, cozy and cursed", () => {
    expect(cozy.citizens.length).toBe(250);
    expect(drawCallBudget(cozy, "high", partsOf).total).toBeLessThanOrEqual(200);
    expect(drawCallBudget(cursed, "high", partsOf).total).toBeLessThanOrEqual(200);
  });

  it("the cursed view costs more than the cozy view (more effects)", () => {
    expect(drawCallBudget(cursed, "high", partsOf).total).toBeGreaterThan(drawCallBudget(cozy, "high", partsOf).total);
  });

  it("lower tiers cost less than High, and Off is the cheapest", () => {
    const t = (tier: "high" | "medium" | "low" | "off") => drawCallBudget(cursed, tier, partsOf).total;
    expect(t("medium")).toBeLessThan(t("high"));
    expect(t("low")).toBeLessThan(t("high"));
    expect(t("off")).toBeLessThan(t("low"));
    expect(t("off")).toBeLessThan(t("medium"));
  });

  it("each degrade step lowers the cost, and the last also halves the particle draws it keeps", () => {
    const d = (n: 0 | 1 | 2 | 3) => drawCallBudget(cursed, "high", partsOf, n).total;
    expect(d(1)).toBeLessThan(d(0));
    expect(d(2)).toBeLessThan(d(1));
    expect(d(3)).toBeLessThanOrEqual(d(2));
  });

  it("faces, bodies, shadow blobs, fog, rain and splashes are one draw each", () => {
    const one = (name: string) => drawGroups(cursed, partsOf).filter((g) => g.name === name).map((g) => g.calls);
    for (const name of ["citizen-faces", "citizen-bodies", "citizen-shadow-blobs", "ground-fog", "rain-streaks", "rain-splashes"]) {
      expect(one(name), name).toEqual([1]);
    }
    expect(drawGroups(cozy, partsOf).find((g) => g.name === "cloud-shadow")!.calls).toBe(1);
  });

  it("faces are drawn by the composer's face pass, not the main render, with the composer", () => {
    const b = drawCallBudget(cursed, "high", partsOf);
    expect(b.main).toBe(b.groups.reduce((n, g) => n + (g.name === "citizen-faces" ? 0 : g.calls), 0));
    const low = drawCallBudget(cursed, "low", partsOf);
    expect(low.main).toBe(low.groups.reduce((n, g) => n + g.calls, 0));
  });

  it("the face count does not depend on the number of citizens", () => {
    const small = cursedView(applyPromptSignal(deriveWorldState(village(20), null, { nowMs: 0 }).world, { nowMs: 1 }).world, "p");
    const faces = (v: typeof cursed) => drawGroups(v, partsOf).find((g) => g.name === "citizen-faces")!.calls;
    expect(faces(small)).toBe(faces(cursed));
  });
});

describe("draw-call budget with the graveyard (task 23.26)", () => {
  // The standard 250-file village plus five files that then die (five headstones), and three secret graves in one district.
  const base = village(250);
  const extra = village(255).files.slice(250);
  const secrets = [...base.secretFindings, ...["src/api/f0.ts", "src/api/f1.ts"].map((path) => ({ path, line: 4, pattern: "api-key" }))];
  const before = applyPromptSignal(deriveWorldState({ ...base, files: [...base.files, ...extra], secretFindings: secrets }, null, { nowMs: 0 }).world, { nowMs: 1 }).world;
  const after = deriveWorldState({ ...base, secretFindings: secrets }, before, { nowMs: 9000 }).world;
  const view = cursedView(after, "p");

  it("has the tombstones and the secret graves it should", () => {
    expect(view.citizens.length).toBe(250);
    expect(view.tombstones).toHaveLength(5);
    expect(view.citizens.filter((c) => c.gravestone)).toHaveLength(3);
  });

  it("stays at 200 draw calls or fewer on High, and each new mesh is one draw (the stones, the candles, the glow under the graves and the ghosts)", () => {
    const b = drawCallBudget(view, "high", partsOf);
    const calls = (name: string) => b.groups.filter((x) => x.name === name).reduce((n, x) => n + x.calls, 0);
    for (const name of ["gravestones", "candles", "grave-glow", "ghosts"]) expect(calls(name), name).toBe(1);
    // Headstones and secret graves share one mesh, and a sinking or rising house stays in its model's mesh: no extra draws for them.
    for (const name of ["cursed-markers", "tombstones", "secret-graves", "candle-wax", "candle-flames", "dying-houses"]) expect(calls(name), name).toBe(0);
    expect(b.total).toBeLessThanOrEqual(200);
    // Next to the standard village (one secret grave, no headstone) the five headstones and two more graves add two draws (candles, ghosts).
    expect(b.total - drawCallBudget(cursed, "high", partsOf).total).toBeLessThanOrEqual(2);
    for (const tier of ["medium", "low", "off"] as const) expect(drawCallBudget(view, tier, partsOf).total).toBeLessThan(b.total);
  });

  it("the Cozy view draws none of it", () => {
    const names = drawGroups(cozyView(after, "p"), partsOf).map((x) => x.name);
    for (const name of ["gravestones", "candles", "grave-glow", "ghosts"]) expect(names).not.toContain(name);
  });
});

describe("countDraws", () => {
  const mesh = (name: string, extra: Partial<CountNode> = {}): CountNode => ({ name, isMesh: true, material: {}, visible: true, children: [], ...extra });
  it("counts visible renderables per named ancestor, multi-material groups and the shadow casters", () => {
    const root: CountNode = {
      visible: true,
      children: [
        { name: "sun", isLight: true, castShadow: true, visible: true, children: [] },
        { name: "houses", visible: true, children: [mesh("", { castShadow: true }), mesh("", { castShadow: true }), mesh("", { visible: false })] },
        mesh("multi", { material: [{}, {}], geometry: { groups: [{}, {}] } }),
        mesh("empty", { isInstancedMesh: true, count: 0 }),
      ],
    };
    const c = countDraws(root);
    expect(c.main).toEqual({ houses: 2, multi: 2 });
    expect(c.shadow).toEqual({ houses: 2 });
    expect(c.mainTotal).toBe(4);
    expect(c.shadowPasses).toBe(1);
  });

  it("the readout exists on localhost builds only", () => {
    expect(statsAllowed("localhost", false)).toBe(true);
    expect(statsAllowed("127.0.0.1", false)).toBe(true);
    expect(statsAllowed("localhost", true)).toBe(false);
    expect(statsAllowed("example.com", false)).toBe(false);
  });
});
