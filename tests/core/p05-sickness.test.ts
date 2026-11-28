import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { computeSickness } from "../../src/core/sickness";
import type { Snapshot, TestFailure } from "../../src/core/types";

// Feature: haunted-chronicle, Property 5: Sickness source and spread equals the reference model
// For all generated Import_Graphs (including cyclic ones), Test_Files, and failures with
// Stack_Frames (including frames in node_modules, in the Test_File, or outside the Snapshot),
// the computed Sick set equals a reference implementation that (a) selects Sickness_Sources as
// specified and (b) reverse-BFS-reaches from Sickness_Sources and failing Test_Files.
// **Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10**

const projectFiles = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "src/f.ts", "src/g.ts", "a.test.ts", "src/g.test.ts"];
// Paths that are never Snapshot files, or that must be rejected as frames.
const outsideFiles = [
  "node_modules/pkg/index.js",
  "src/node_modules/x/y.js",
  "../outside.ts",
  "/abs/path.ts",
  "C:/win/path.ts",
  "ghost.ts",
  "src/missing.ts",
];
const framePath = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...projectFiles) },
  { weight: 3, arbitrary: fc.constantFrom(...outsideFiles) },
);

const failureArb: fc.Arbitrary<TestFailure> = fc.record({
  testFile: fc.constantFrom("a.test.ts", "src/g.test.ts", "missing.test.ts"),
  message: fc.constant("boom"),
  stackFrames: fc.array(
    fc.record({ path: framePath, line: fc.integer({ min: 1, max: 200 }) }),
    { maxLength: 5 },
  ),
});

const snapshotArb: fc.Arbitrary<Snapshot> = fc
  .record({
    files: fc.subarray(projectFiles, { minLength: 0 }),
    edges: fc.array(
      fc.record({
        from: fc.constantFrom(...projectFiles, "ghost.ts"),
        to: fc.constantFrom(...projectFiles, "ghost.ts"),
      }),
      { maxLength: 25 },
    ),
    failures: fc.array(failureArb, { maxLength: 4 }),
  })
  .map(({ files, edges, failures }) => ({
    projectName: "p",
    files: files.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: edges,
    tasks: [],
    testFailures: failures,
    secretFindings: [],
  }));

/** Independent reference: sources by simple rules, spread by fixpoint iteration. */
function reference(s: Snapshot): { sources: Set<string>; sick: Set<string> } {
  const known = new Set(s.files.map((f) => f.path));
  const sources = new Set<string>();
  const sick = new Set<string>();
  for (const f of s.testFailures) {
    if (known.has(f.testFile)) sick.add(f.testFile);
    const ok = (p: string) =>
      known.has(p) && p !== f.testFile && !p.split("/").includes("node_modules") &&
      !p.startsWith("/") && !p.startsWith("../") && !/^[A-Za-z]:/.test(p);
    const frame = f.stackFrames.find((fr) => ok(fr.path));
    if (frame) sources.add(frame.path);
    else for (const e of s.importEdges) if (e.from === f.testFile && known.has(e.to)) sources.add(e.to);
  }
  for (const p of sources) sick.add(p);
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of s.importEdges) {
      if (known.has(e.from) && known.has(e.to) && sick.has(e.to) && !sick.has(e.from)) {
        sick.add(e.from);
        changed = true;
      }
    }
  }
  return { sources, sick };
}

describe("Property 5: sickness source and spread equals the reference model", () => {
  it("matches the reference for sources, failing test files, and the sick set", () => {
    fc.assert(
      fc.property(snapshotArb, (snap) => {
        const got = computeSickness(snap);
        const ref = reference(snap);
        expect(got.sources).toEqual([...ref.sources].sort());
        expect(got.sick).toEqual([...ref.sick].sort());
        const known = new Set(snap.files.map((f) => f.path));
        expect(got.failingTestFiles).toEqual(
          [...new Set(snap.testFailures.map((f) => f.testFile).filter((t) => known.has(t)))].sort(),
        );
        // spreadFrom parents are sick and are imported by the child.
        for (const [child, parent] of Object.entries(got.spreadFrom)) {
          expect(got.sick).toContain(parent);
          expect(snap.importEdges.some((e) => e.from === child && e.to === parent)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("handles a cycle", () => {
    const snap: Snapshot = {
      projectName: "p",
      files: ["a.ts", "b.ts", "a.test.ts"].map((path) => ({ path })),
      omittedFileCount: 0,
      importEdges: [
        { from: "a.ts", to: "b.ts" },
        { from: "b.ts", to: "a.ts" },
      ],
      tasks: [],
      testFailures: [
        {
          testFile: "a.test.ts",
          message: "x",
          stackFrames: [
            { path: "node_modules/z/i.js", line: 1 },
            { path: "a.test.ts", line: 2 },
            { path: "b.ts", line: 3 },
          ],
        },
      ],
      secretFindings: [],
    };
    const r = computeSickness(snap);
    expect(r.sources).toEqual(["b.ts"]);
    expect(r.sick).toEqual(["a.test.ts", "a.ts", "b.ts"]);
  });
});
