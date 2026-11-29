import { describe, expect, it } from "vitest";
import { countWords, hasEmoji, reduceChronicle } from "@core/chronicle";
import { citizenSeed } from "@core/hash";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import type { Event, Snapshot, WorldState } from "@core/types";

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

const world = (paths: string[], extra: Partial<Snapshot> = {}): WorldState =>
  deriveWorldState(snap(paths, extra), null, { nowMs: 0 }).world;

const born = (path: string, seq: number, atMs: number): Event => ({ type: "citizen_born", path, seq, atMs });

describe("Chronicler", () => {
  it("writes one short, emoji-free entry with a real Evidence_Line once the window closes", () => {
    const w0 = world(["src/a.ts"]);
    const r = deriveWorldState(snap(["src/a.ts", "src/b.ts"]), w0, { nowMs: 1000 });
    const open = reduceChronicle(r.world, r.events, { nowMs: 1000 });
    expect(open.chronicle).toEqual([]);
    expect(open.chronicleOpen).toHaveLength(1);

    const closed = reduceChronicle(open, [], { nowMs: 4000 });
    expect(closed.chronicleOpen).toEqual([]);
    expect(closed.chronicle).toHaveLength(1);
    const [entry] = closed.chronicle;
    expect(entry).toMatchObject({ seq: 0, atMs: 1000, eventType: "citizen_born", representedCount: 1 });
    expect(entry!.evidence.path).toBe("src/b.ts");
    expect(entry!.text).toContain("b.ts");
    expect(countWords(entry!.text)).toBeLessThanOrEqual(30);
    expect(hasEmoji(entry!.text)).toBe(false);
  });

  it("groups same-type events within 3000 ms of the anchor and names the lowest-seed file", () => {
    const paths = ["a.ts", "b.ts", "c.ts", "d.ts"];
    const w = world(paths);
    const events = [born("a.ts", 0, 100), born("b.ts", 1, 2000), born("c.ts", 2, 3100), born("d.ts", 3, 3101)];
    const out = reduceChronicle(w, events, { nowMs: 10_000 });
    expect(out.chronicle).toHaveLength(2);
    const [g1, g2] = out.chronicle;
    expect(g1).toMatchObject({ seq: 0, atMs: 100, representedCount: 3 });
    const lowest = ["a.ts", "b.ts", "c.ts"].sort((x, y) => citizenSeed(x) - citizenSeed(y))[0];
    expect(g1!.evidence.path).toBe(lowest);
    expect(g2).toMatchObject({ seq: 3, atMs: 3101, representedCount: 1 });
    expect(g2!.evidence.path).toBe("d.ts");
  });

  it("is deterministic: equal events give equal entries", () => {
    const w = world(["x/one.ts", "x/two.ts"]);
    const ev = [born("x/two.ts", 5, 50)];
    expect(reduceChronicle(w, ev, { nowMs: 9000 }).chronicle).toEqual(
      reduceChronicle(w, ev, { nowMs: 9000 }).chronicle,
    );
  });

  it("generates no entry for a path never seen this session", () => {
    const w = world(["a.ts"]);
    const out = reduceChronicle(w, [born("ghost.ts", 0, 0)], { nowMs: 9000 });
    expect(out.chronicle).toEqual([]);
    expect(out.chronicleOpen).toEqual([]);
  });

  it("names a deleted path only in a citizen died entry", () => {
    const w0 = world(["a.ts", "gone.ts"]);
    const r = deriveWorldState(snap(["a.ts"]), w0, { nowMs: 0 });
    const died = reduceChronicle(r.world, r.events, { nowMs: 5000 });
    expect(died.chronicle.map((e) => [e.eventType, e.evidence.path])).toEqual([["citizen_died", "gone.ts"]]);
    const sick: Event = { type: "citizen_sick", path: "gone.ts", seq: 9, atMs: 0 };
    expect(reduceChronicle(r.world, [sick], { nowMs: 5000 }).chronicle).toEqual([]);
  });

  it("anchors a task entry on the spec's tasks.md and keeps the line", () => {
    const tasksFile = ".kiro/specs/demo/tasks.md";
    const w = world([tasksFile, "a.ts"]);
    const ev: Event = { type: "task_ticked", specName: "demo", line: 7, seq: 0, atMs: 0 };
    const [entry] = reduceChronicle(w, [ev], { nowMs: 3000 }).chronicle;
    expect(entry!.evidence).toMatchObject({ path: tasksFile, line: 7 });
  });

  it("records the first prompt against a real file and runs while cozy too", () => {
    const w = world(["a.ts", "b.ts"]);
    const p = applyPromptSignal(w, { nowMs: 10 });
    const out = reduceChronicle(p.world, p.events, { nowMs: 3010 });
    expect(out.chronicle).toHaveLength(1);
    expect(out.chronicle[0]!.eventType).toBe("first_prompt");
    expect(["a.ts", "b.ts"]).toContain(out.chronicle[0]!.evidence.path);

    const cozy = reduceChronicle(w, [born("a.ts", 0, 0)], { nowMs: 3000 });
    expect(cozy.phase).toBe("cozy");
    expect(cozy.chronicle).toHaveLength(1);
  });

  it("strips emoji from file names", () => {
    const w = world(["🎃 pumpkin.ts"]);
    const [entry] = reduceChronicle(w, [born("🎃 pumpkin.ts", 0, 0)], { nowMs: 3000 }).chronicle;
    expect(hasEmoji(entry!.text)).toBe(false);
    expect(entry!.evidence.path).toBe("🎃 pumpkin.ts");
  });
});
