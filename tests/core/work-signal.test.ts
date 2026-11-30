// First sign of work curses once (req 8.1, 8.4, 8.7).
import { describe, expect, it } from "vitest";
import { reduceChronicle } from "@core/chronicle";
import type { Snapshot } from "@core/types";
import { applyPromptSignal, applyWorkSignal, deriveWorldState, trackedChanges } from "@core/world";

const snap = (paths: string[]): Snapshot => ({
  projectName: "p",
  files: paths.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});

describe("applyWorkSignal", () => {
  const base = deriveWorldState(snap(["src/a.ts", "b.ts"]), null, { nowMs: 0 }).world;

  it("the first change curses once with a first_prompt event naming the path", () => {
    const r = applyWorkSignal(base, "src/a.ts", { nowMs: 5 });
    expect(r.world.phase).toBe("cursed");
    expect(r.world.jinxSeq).toBe(base.nextSeq);
    expect(r.events).toEqual([{ type: "first_prompt", path: "src/a.ts", seq: base.nextSeq, atMs: 5 }]);
    const later = applyWorkSignal(r.world, "b.ts", { nowMs: 9 });
    expect(later.world).toBe(r.world);
    expect(later.events).toEqual([]);
  });

  it("a prompt after the change does not re-curse, nor a change after a prompt", () => {
    const byChange = applyWorkSignal(base, "b.ts", { nowMs: 1 }).world;
    expect(applyPromptSignal(byChange, { nowMs: 2 })).toEqual({ world: byChange, events: [] });
    const byPrompt = applyPromptSignal(base, { nowMs: 1 }).world;
    expect(applyWorkSignal(byPrompt, "b.ts", { nowMs: 2 })).toEqual({ world: byPrompt, events: [] });
  });

  it("does not mutate the input world", () => {
    applyWorkSignal(base, "b.ts", { nowMs: 1 });
    expect(base.phase).toBe("cozy");
    expect(base.jinxSeq).toBeNull();
  });

  it("the Chronicle tells it as a touch, with the changed house as evidence", () => {
    const r = applyWorkSignal(base, "src/a.ts", { nowMs: 1 });
    const w = reduceChronicle(r.world, r.events, { nowMs: 10_000 });
    expect(w.chronicle).toHaveLength(1);
    expect(w.chronicle[0]).toMatchObject({
      eventType: "first_prompt",
      text: "You touched a.ts, and the sky went black. The bells of Nevermerge rang once. I opened my book.",
      evidence: { path: "src/a.ts", detail: "the Castle: first change" },
    });
  });

  it("a removed house falls back to a current house as evidence", () => {
    const after = deriveWorldState(snap(["b.ts"]), base, { nowMs: 1 }).world;
    const r = applyWorkSignal(after, "src/a.ts", { nowMs: 1 });
    const entry = reduceChronicle(r.world, r.events, { nowMs: 10_000 }).chronicle.find((e) => e.eventType === "first_prompt");
    expect(entry?.evidence.path).toBe("b.ts");
    expect(entry?.text.startsWith("You touched the village,")).toBe(true);
  });
});

describe("trackedChanges", () => {
  it("keeps only File_Nodes of either Snapshot, once each, in order", () => {
    const before = snap(["a.ts", "gone.ts"]);
    const after = snap(["a.ts", "new.ts"]);
    const raw = [".haunted/test-results.json", "dist/cli.js", "new.ts", "ignored.log", "gone.ts", "a.ts", "new.ts"];
    expect(trackedChanges(raw, before, after)).toEqual(["new.ts", "gone.ts", "a.ts"]);
    expect(trackedChanges([".haunted/x", "node_modules/m/i.js"], before, after)).toEqual([]);
  });
});
