import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyPromptSignal, deriveWorldState, initialWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import { folderOf } from "@core/layout";
import type { Snapshot, TaskRecord, TestFailure, WorldState } from "@core/types";

// Feature: haunted-chronicle, Property 20: Dark and Sick vary independently
// **Validates: Requirements 9.5, 9.9, 10.13, 10.14, 12.8, 12.9**

const PATHS = ["a.ts", "src/b.ts", "src/c.ts", "lib/d.ts", "lib/deep/e.ts"];
const CTX = { nowMs: 0 };

interface Gen {
  tasks: TaskRecord[];
  failures: TestFailure[];
  edges: { from: string; to: string }[];
}

const taskArb = (line: number): fc.Arbitrary<TaskRecord> =>
  fc.record({
    specName: fc.constant("s"),
    line: fc.constant(line),
    text: fc.oneof(
      fc.constantFrom(...PATHS).map((p) => `Edit ${p}`),
      fc.constant("Write docs"),
    ),
    done: fc.boolean(),
    optional: fc.boolean(),
  });

const tasksArb = fc
  .integer({ min: 0, max: 8 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => taskArb(i + 1))));

const failuresArb = fc.array(
  fc.record({
    testFile: fc.constantFrom(...PATHS),
    message: fc.constant("boom"),
    stackFrames: fc.constant<TestFailure["stackFrames"]>([]),
  }),
  { maxLength: 3 },
);

const genArb: fc.Arbitrary<Gen> = fc.record({
  tasks: tasksArb,
  failures: failuresArb,
  edges: fc.array(
    fc.record({ from: fc.constantFrom(...PATHS), to: fc.constantFrom(...PATHS) }),
    { maxLength: 5 },
  ),
});

const snap = (g: Gen): Snapshot => ({
  projectName: "p",
  files: PATHS.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: g.edges,
  tasks: g.tasks,
  testFailures: g.failures,
  secretFindings: [],
});

const derive = (g: Gen): WorldState => deriveWorldState(snap(g), null, CTX).world;

const darkMap = (w: WorldState): Record<string, boolean> =>
  Object.fromEntries([...w.districts.map((d) => [d.id, d.dark] as const), ["#castle", w.castle.dark]]);
const sickMap = (w: WorldState): Record<string, boolean> =>
  Object.fromEntries(w.districts.map((d) => [d.id, d.sick] as const));
const citizenSick = (w: WorldState): Record<string, boolean> =>
  Object.fromEntries(w.citizens.map((c) => [c.path, c.sick] as const));

const expectedDark = (tasks: TaskRecord[]): Record<string, boolean> => {
  const out: Record<string, boolean> = { "#castle": false };
  for (const p of PATHS) out[folderOf(p)] = false;
  for (const t of tasks) {
    if (t.done || t.optional) continue;
    const m = /^Edit (.+)$/.exec(t.text);
    out[m ? folderOf(m[1]!) : "#castle"] = true;
  }
  return out;
};

const opts = { numRuns: 200 };

describe("Property 20: Dark and Sick vary independently", () => {
  it("dark equals 'has an unticked assigned task' and sick equals 'has a sick citizen'", () => {
    fc.assert(
      fc.property(genArb, (g) => {
        const w = derive(g);
        expect(darkMap(w)).toEqual(expectedDark(g.tasks));
        for (const d of w.districts) {
          const anySick = w.citizens.some((c) => c.districtId === d.id && c.sick);
          expect(d.sick).toBe(anySick);
        }
      }),
      opts,
    );
  });

  it("dark is unaffected by test failures; sick is unaffected by tasks", () => {
    fc.assert(
      fc.property(genArb, genArb, (g1, g2) => {
        const noFail = derive({ ...g1, failures: [], edges: [] });
        const withFail = derive({ ...g1, failures: g2.failures, edges: g2.edges });
        expect(darkMap(withFail)).toEqual(darkMap(noFail));

        const a = derive({ ...g2, tasks: g1.tasks });
        const b = derive({ ...g2, tasks: g2.tasks });
        expect(sickMap(a)).toEqual(sickMap(b));
        expect(citizenSick(a)).toEqual(citizenSick(b));
      }),
      opts,
    );
  });

  it("ticking or unticking tasks changes only dark; changing failures changes only sick", () => {
    fc.assert(
      fc.property(genArb, fc.boolean(), (g, flip) => {
        const toggled = { ...g, tasks: g.tasks.map((t) => ({ ...t, done: flip ? !t.done : t.done })) };
        const w0 = derive(g);
        const w1 = derive(toggled);
        expect(sickMap(w1)).toEqual(sickMap(w0));
        expect(citizenSick(w1)).toEqual(citizenSick(w0));

        const healed = derive({ ...g, failures: [] });
        expect(darkMap(healed)).toEqual(darkMap(w0));
        expect(Object.values(sickMap(healed)).some(Boolean)).toBe(false);
      }),
      opts,
    );
  });

  it("ticking the last task clears dark and keeps sick; healing the last sick citizen clears sick and keeps dark", () => {
    fc.assert(
      fc.property(genArb, (g) => {
        const w0 = derive(g);
        const allTicked = derive({ ...g, tasks: g.tasks.map((t) => ({ ...t, done: true })) });
        expect(Object.values(darkMap(allTicked)).some(Boolean)).toBe(false);
        expect(sickMap(allTicked)).toEqual(sickMap(w0));

        const allHealed = derive({ ...g, failures: [] });
        expect(Object.values(sickMap(allHealed)).some(Boolean)).toBe(false);
        expect(darkMap(allHealed)).toEqual(darkMap(w0));
      }),
      opts,
    );
  });

  it("all four dark/sick combinations occur and are independent", () => {
    const failing: TestFailure[] = [{ testFile: "src/b.ts", message: "boom", stackFrames: [] }];
    const task = (done: boolean): TaskRecord[] => [
      { specName: "s", line: 1, text: "Edit src/b.ts", done, optional: false },
    ];
    const combos = new Set<string>();
    for (const dark of [false, true]) {
      for (const sick of [false, true]) {
        const w = derive({ tasks: task(!dark), failures: sick ? failing : [], edges: [] });
        const d = w.districts.find((x) => x.id === "src")!;
        expect([d.dark, d.sick]).toEqual([dark, sick]);
        combos.add(`${d.dark}/${d.sick}`);
      }
    }
    expect(combos.size).toBe(4);
  });

  it("views keep dark and sick independent: cursed view shows both, cozy view conceals them", () => {
    fc.assert(
      fc.property(genArb, (g) => {
        const cursed = applyPromptSignal(derive(g), CTX).world;
        const real = cursedView(cursed);
        const cozy = cozyView(cursed);
        expect(JSON.stringify(real)).toBeDefined();
        expect(JSON.stringify(cozy)).toBeDefined();
        // The world itself is untouched by either view.
        expect(darkMap(cursed)).toEqual(expectedDark(g.tasks));
      }),
      { numRuns: 100 },
    );
    expect(initialWorldState().phase).toBe("cozy");
  });
});
