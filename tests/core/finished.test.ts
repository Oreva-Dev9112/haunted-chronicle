import { describe, expect, it } from "vitest";
import { applyFinishDeclaration, finishGate } from "../../src/core/finished";
import { applyPromptSignal, deriveWorldState } from "../../src/core/world";
import type { Snapshot, WorldState } from "../../src/core/types";

const ctx = { nowMs: 1000 };

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    projectName: "p",
    files: [{ path: "a.ts" }, { path: "b.ts" }],
    tasks: [],
    secretFindings: [],
    testFailures: [],
    importEdges: [],
    omittedFileCount: 0,
    ...over,
  } as unknown as Snapshot;
}

function cursedWorld(s: Snapshot): WorldState {
  const w = deriveWorldState(s, null, ctx).world;
  return applyPromptSignal(w, ctx).world;
}

const task = (done: boolean, optional = false) => ({
  specName: "s",
  line: 1,
  text: "thing",
  done,
  optional,
});

describe("finishGate", () => {
  it("passes when clean and cursed", () => {
    const s = snap({ tasks: [task(true)] });
    expect(finishGate(s, cursedWorld(s))).toEqual({ ok: true, blockers: [] });
  });

  it("blocks while cozy", () => {
    const s = snap();
    expect(finishGate(s, deriveWorldState(s, null, ctx).world).blockers).toEqual(["phase"]);
  });

  it("blocks on an unticked required task but not an optional one", () => {
    const open = snap({ tasks: [task(false)] });
    expect(finishGate(open, cursedWorld(open)).blockers).toEqual(["tasks"]);
    const opt = snap({ tasks: [task(false, true)] });
    expect(finishGate(opt, cursedWorld(opt)).ok).toBe(true);
  });

  it("blocks on a secret", () => {
    const s = snap({ secretFindings: [{ path: "a.ts", line: 1, pattern: "api-key" }] });
    expect(finishGate(s, cursedWorld(s)).blockers).toEqual(["secrets"]);
  });
});

describe("applyFinishDeclaration", () => {
  it("sets finished and emits one finished event when the gate passes", () => {
    const s = snap();
    const w = cursedWorld(s);
    const r = applyFinishDeclaration(w, s, { nowMs: 2000 });
    expect(r.world.finished).toBe(true);
    expect(r.events).toEqual([{ type: "finished", seq: w.nextSeq, atMs: 2000 }]);
    expect(r.world.nextSeq).toBe(w.nextSeq + 1);
    expect(w.finished).toBe(false);
  });

  it("changes nothing when the gate is closed or already finished", () => {
    const s = snap({ tasks: [task(false)] });
    const w = cursedWorld(s);
    expect(applyFinishDeclaration(w, s, ctx)).toEqual({ world: w, events: [] });
    const clean = snap();
    const done = applyFinishDeclaration(cursedWorld(clean), clean, ctx).world;
    expect(applyFinishDeclaration(done, clean, ctx)).toEqual({ world: done, events: [] });
  });

  it("is cleared by deriveWorldState on a new problem, kept on clean snapshots and prompt signals", () => {
    const s = snap();
    const done = applyFinishDeclaration(cursedWorld(s), s, ctx).world;
    expect(deriveWorldState(s, done, ctx).world.finished).toBe(true);
    expect(applyPromptSignal(done, ctx).world.finished).toBe(true);
    const withTask = snap({ tasks: [task(false)] });
    expect(deriveWorldState(withTask, done, ctx).world.finished).toBe(false);
    const withSecret = snap({ secretFindings: [{ path: "a.ts", line: 1, pattern: "api-key" }] });
    expect(deriveWorldState(withSecret, done, ctx).world.finished).toBe(false);
  });
});
