import { describe, expect, it } from "vitest";
import { deriveProblems } from "@core/problems";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import type { Snapshot } from "@core/types";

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

const problemsOf = (s: Snapshot) => deriveProblems(s, deriveWorldState(s, null, { nowMs: 0 }).world);

describe("deriveProblems", () => {
  it("returns an empty list when nothing is wrong", () => {
    expect(problemsOf(snap(["src/a.ts"], { tasks: [{ specName: "s", line: 3, text: "x", done: true, optional: false }] }))).toEqual([]);
  });

  it("reports the Sickness_Source at its stack-frame line and importers as sick_by_import", () => {
    const s = snap(["src/a.ts", "src/b.ts", "tests/a.test.ts"], {
      importEdges: [
        { from: "tests/a.test.ts", to: "src/a.ts" },
        { from: "src/b.ts", to: "src/a.ts" },
      ],
      testFailures: [
        {
          testFile: "tests/a.test.ts",
          message: "expected 1 to be 2\n  at long trace",
          stackFrames: [
            { path: "node_modules/x/index.js", line: 9 },
            { path: "src/a.ts", line: 42 },
          ],
        },
      ],
    });
    expect(problemsOf(s)).toEqual([
      {
        kind: "sickness_source",
        path: "src/a.ts",
        line: 42,
        description: "Failing test tests/a.test.ts breaks here: expected 1 to be 2",
      },
      { kind: "sick_by_import", path: "src/b.ts", line: null, description: "Sick because it imports sick file src/a.ts" },
    ]);
  });

  it("falls back to the test file's direct imports when no frame qualifies", () => {
    const s = snap(["src/a.ts", "tests/a.test.ts"], {
      importEdges: [{ from: "tests/a.test.ts", to: "src/a.ts" }],
      testFailures: [{ testFile: "tests/a.test.ts", message: "boom", stackFrames: [{ path: "tests/a.test.ts", line: 5 }] }],
    });
    const [p] = problemsOf(s);
    expect(p).toMatchObject({ kind: "sickness_source", path: "src/a.ts", line: null });
  });

  it("reports secrets by pattern and line, never a value, and unticked tasks by tasks.md line", () => {
    const s = snap(["src/key.ts"], {
      secretFindings: [{ path: "src/key.ts", line: 7, pattern: "AWS access key" }],
      tasks: [
        { specName: "demo", line: 12, text: "Fix src/key.ts", done: false, optional: false },
        { specName: "demo", line: 13, text: "Done one", done: true, optional: false },
      ],
    });
    expect(problemsOf(s)).toEqual([
      { kind: "secret", path: "src/key.ts", line: 7, description: "Possible secret (AWS access key)" },
      {
        kind: "task",
        path: ".kiro/specs/demo/tasks.md",
        line: 12,
        description: "Unticked task in spec demo: Fix src/key.ts",
      },
    ]);
  });

  it("ignores files and secrets not in the Snapshot", () => {
    const s = snap(["src/a.ts"], {
      secretFindings: [{ path: "gone.ts", line: 1, pattern: "token" }],
      testFailures: [{ testFile: "gone.test.ts", message: "x", stackFrames: [{ path: "gone.ts", line: 2 }] }],
    });
    expect(problemsOf(s)).toEqual([]);
  });

  it("does not depend on the Phase", () => {
    const s = snap(["src/a.ts", "tests/a.test.ts"], {
      importEdges: [{ from: "tests/a.test.ts", to: "src/a.ts" }],
      testFailures: [{ testFile: "tests/a.test.ts", message: "m", stackFrames: [{ path: "src/a.ts", line: 3 }] }],
      secretFindings: [{ path: "src/a.ts", line: 1, pattern: "token" }],
      tasks: [{ specName: "s", line: 1, text: "t", done: false, optional: false }],
    });
    const cozy = deriveWorldState(s, null, { nowMs: 0 }).world;
    const cursed = applyPromptSignal(cozy, { nowMs: 1 }).world;
    expect(cursed.phase).toBe("cursed");
    expect(deriveProblems(s, cursed)).toEqual(deriveProblems(s, cozy));
    expect(deriveProblems(s, cozy).length).toBe(3);
  });
});
