import { describe, expect, it } from "vitest";
import { diffFiles } from "@core/events";
import { deriveWorldState } from "@core/world";
import type { Snapshot, WorldState } from "@core/types";

function snap(paths: string[], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    projectName: "p",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
    ...extra,
  };
}

const types = (events: { type: string }[]) => events.map((e) => e.type);

describe("event derivation", () => {
  it("emits no events, and no births, for the initial scan", () => {
    const r = deriveWorldState(snap(["a.ts", "src/b.ts"]), null, { nowMs: 5 });
    expect(r.events).toEqual([]);
    expect(r.world.nextSeq).toBe(0);
    expect(r.world.tombstones).toEqual([]);
  });

  it("stamps events with consecutive seq and atMs from ctx", () => {
    const w0 = deriveWorldState(snap(["a.ts"]), null, { nowMs: 0 }).world;
    const r = deriveWorldState(snap(["b.ts", "c.ts"]), w0, { nowMs: 1234 });
    expect(r.events).toEqual([
      { type: "citizen_died", path: "a.ts", seq: 0, atMs: 1234 },
      { type: "citizen_born", path: "b.ts", seq: 1, atMs: 1234 },
      { type: "citizen_born", path: "c.ts", seq: 2, atMs: 1234 },
    ]);
    expect(r.world.nextSeq).toBe(3);
  });

  it("leaves a Tombstone at the dead Citizen's tile and removes it on re-creation", () => {
    const w0 = deriveWorldState(snap(["a.ts", "b.ts"]), null, { nowMs: 0 }).world;
    const tile = w0.citizens.find((c) => c.path === "a.ts")!.tile;
    const w1 = deriveWorldState(snap(["b.ts"]), w0, { nowMs: 1 });
    expect(w1.world.tombstones).toEqual([{ path: "a.ts", tile, diedAtEventSeq: 0, atMs: 1 }]);
    expect(w1.world.citizens.map((c) => c.path)).toEqual(["b.ts"]);

    // The Tombstone stays across unrelated derivations.
    const w2 = deriveWorldState(snap(["b.ts"]), w1.world, { nowMs: 2 });
    expect(w2.events).toEqual([]);
    expect(w2.world.tombstones.map((t) => t.path)).toEqual(["a.ts"]);
    expect(w2.world.citizens.some((c) => c.tile.q === tile.q && c.tile.r === tile.r)).toBe(false);

    const w3 = deriveWorldState(snap(["a.ts", "b.ts"]), w2.world, { nowMs: 3 });
    expect(w3.events).toEqual([{ type: "citizen_born", path: "a.ts", seq: 1, atMs: 3 }]);
    expect(w3.world.tombstones).toEqual([]);
  });

  it("a rename gives exactly one death and one birth", () => {
    const w0 = deriveWorldState(snap(["src/old.ts", "x.ts"]), null, { nowMs: 0 }).world;
    const r = deriveWorldState(snap(["src/new.ts", "x.ts"]), w0, { nowMs: 1 });
    expect(types(r.events)).toEqual(["citizen_died", "citizen_born"]);
    expect(r.events.map((e) => ("path" in e ? e.path : null))).toEqual(["src/old.ts", "src/new.ts"]);
  });

  it("emits nothing for paths entering or leaving the 300-file window", () => {
    // Window of two files: c.ts is omitted.
    const w0 = deriveWorldState(snap(["a.ts", "b.ts"], { omittedFileCount: 1 }), null, { nowMs: 0 }).world;
    // b.ts is pushed out by a new file "a2.ts" (sorts before b.ts): a2 is born, b leaves silently.
    const r1 = deriveWorldState(snap(["a.ts", "a2.ts"], { omittedFileCount: 2 }), w0, { nowMs: 1 });
    expect(r1.events.map((e) => [e.type, "path" in e ? e.path : null])).toEqual([["citizen_born", "a2.ts"]]);
    expect(r1.world.tombstones).toEqual([]);
    // a2.ts is deleted, so b.ts re-enters the window: a2 dies, b enters silently.
    const r2 = deriveWorldState(snap(["a.ts", "b.ts"], { omittedFileCount: 1 }), r1.world, { nowMs: 2 });
    expect(r2.events.map((e) => [e.type, "path" in e ? e.path : null])).toEqual([["citizen_died", "a2.ts"]]);
    expect(r2.world.tombstones.map((t) => t.path)).toEqual(["a2.ts"]);
  });

  it("diffFiles treats a deleted path before the window cut-off as a death", () => {
    const prev = { paths: ["a.ts", "b.ts"], omittedFileCount: 1 };
    const next = { paths: ["b.ts", "c.ts"], omittedFileCount: 0 };
    expect(diffFiles(prev, next, new Set())).toEqual({ born: [], died: ["a.ts"] });
  });

  it("emits sickness, spread, and healing events", () => {
    const edges = [{ from: "app.ts", to: "lib.ts" }];
    const failure = { testFile: "lib.test.ts", message: "m", stackFrames: [{ path: "lib.ts", line: 3 }] };
    const files = ["app.ts", "lib.test.ts", "lib.ts"];
    const w0 = deriveWorldState(snap(files, { importEdges: edges }), null, { nowMs: 0 }).world;
    const r1 = deriveWorldState(snap(files, { importEdges: edges, testFailures: [failure] }), w0, { nowMs: 1 });
    expect(r1.events.map(({ seq: _s, atMs: _a, ...e }) => e)).toEqual([
      { type: "sickness_spread", path: "app.ts", fromPath: "lib.ts" },
      { type: "citizen_sick", path: "lib.test.ts" },
      { type: "citizen_sick", path: "lib.ts" },
    ]);
    const r2 = deriveWorldState(snap(files, { importEdges: edges }), r1.world, { nowMs: 2 });
    expect(types(r2.events)).toEqual(["citizen_healed", "citizen_healed", "citizen_healed", "district_freed"]);
  });

  it("emits secret found and removed events with the finding's line", () => {
    const files = ["src/k.ts"];
    const w0 = deriveWorldState(snap(files), null, { nowMs: 0 }).world;
    const secretFindings = [
      { path: "src/k.ts", line: 9, pattern: "aws-key" },
      { path: "src/k.ts", line: 4, pattern: "aws-key" },
    ];
    const r1 = deriveWorldState(snap(files, { secretFindings }), w0, { nowMs: 1 });
    expect(r1.events.map(({ seq: _s, atMs: _a, ...e }) => e)).toEqual([
      { type: "secret_found", path: "src/k.ts", line: 4 },
    ]);
    const r2 = deriveWorldState(snap(files), r1.world, { nowMs: 2 });
    expect(r2.events.map(({ seq: _s, atMs: _a, ...e }) => e)).toEqual([
      { type: "secret_removed", path: "src/k.ts" },
      { type: "district_freed", districtId: "src" },
    ]);
  });

  it("emits task ticked and district freed, but not for a deleted citizen's problems", () => {
    const task = (done: boolean) => ({ specName: "s", line: 7, text: "Fix src/a.ts", done, optional: false });
    const w0 = deriveWorldState(snap(["src/a.ts"], { tasks: [task(false)] }), null, { nowMs: 0 }).world;
    expect(w0.openTaskIds).toEqual(["s:7"]);
    const r1 = deriveWorldState(snap(["src/a.ts"], { tasks: [task(true)] }), w0, { nowMs: 1 });
    expect(r1.events.map(({ seq: _s, atMs: _a, ...e }) => e)).toEqual([
      { type: "task_ticked", specName: "s", line: 7 },
      { type: "district_freed", districtId: "src" },
    ]);

    const sick: WorldState = deriveWorldState(
      snap(["b.ts"], { secretFindings: [{ path: "b.ts", line: 1, pattern: "x" }] }),
      r1.world,
      { nowMs: 2 },
    ).world;
    const r3 = deriveWorldState(snap(["c.ts"]), sick, { nowMs: 3 });
    // b.ts dies with its Gravestone: no secret_removed, but the root District is now freed.
    expect(types(r3.events)).toEqual(["citizen_died", "citizen_born", "district_freed"]);
  });
});
