import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyPromptSignal, deriveWorldState, initialWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { ChronicleEntry, Snapshot, WorldState } from "@core/types";

// Feature: haunted-chronicle, Property 24: Concealment invariance
// **Validates: Requirements 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 21.9, 21.10**

const PATHS = ["a.ts", "src/b.ts", "src/c.ts", "lib/d.ts", "lib/deep/e.ts", "f.md"];

const pathsArb = fc.uniqueArray(fc.constantFrom(...PATHS), { minLength: 1 });

const snapshotArb: fc.Arbitrary<Snapshot> = pathsArb.chain((paths) =>
  fc.record({
    projectName: fc.constant("p"),
    files: fc.constant(paths.map((path) => ({ path }))),
    omittedFileCount: fc.constant(0),
    importEdges: fc.array(
      fc.record({ from: fc.constantFrom(...paths), to: fc.constantFrom(...paths) }),
      { maxLength: 6 },
    ),
    tasks: fc.array(
      fc.record({
        specName: fc.constantFrom("s1", "s2"),
        line: fc.integer({ min: 1, max: 40 }),
        text: fc.oneof(
          fc.constantFrom(...PATHS).map((p) => `Edit ${p}`),
          fc.constant("Write docs"),
          fc.constant("Update src/ things"),
        ),
        done: fc.boolean(),
        optional: fc.boolean(),
      }),
      { maxLength: 6 },
    ),
    testFailures: fc.array(
      fc.record({
        testFile: fc.constantFrom(...paths),
        message: fc.constant("boom"),
        stackFrames: fc.array(
          fc.record({ path: fc.constantFrom(...paths), line: fc.integer({ min: 1, max: 50 }) }),
          { maxLength: 2 },
        ),
      }),
      { maxLength: 3 },
    ),
    secretFindings: fc.array(
      fc.record({
        path: fc.constantFrom(...paths),
        line: fc.integer({ min: 1, max: 50 }),
        pattern: fc.constant("aws-key"),
      }),
      { maxLength: 3 },
    ),
  }),
);

function healthy(s: Snapshot): Snapshot {
  return {
    ...s,
    tasks: s.tasks.map((t) => ({ ...t, done: true })),
    testFailures: [],
    secretFindings: [],
  };
}

const entryArb: fc.Arbitrary<ChronicleEntry> = fc.record({
  seq: fc.nat({ max: 50 }),
  atMs: fc.nat(),
  eventType: fc.constantFrom("citizen_sick" as const, "secret_found" as const),
  text: fc.string({ maxLength: 40 }),
  evidence: fc.record({ path: fc.constantFrom(...PATHS) }),
  representedCount: fc.integer({ min: 1, max: 5 }),
});

/** A previous world: derived from an earlier snapshot (so deletions yield tombstones). */
const previousArb: fc.Arbitrary<WorldState> = fc
  .record({
    earlier: snapshotArb,
    signalled: fc.boolean(),
    chronicle: fc.array(entryArb, { maxLength: 5 }),
    jinxSeq: fc.option(fc.nat({ max: 50 }), { nil: null }),
    deadPaths: fc.array(fc.constantFrom(...PATHS), { maxLength: 3 }),
  })
  .map(({ earlier, signalled, chronicle, jinxSeq, deadPaths }) => {
    let w = deriveWorldState(earlier, null, { nowMs: 0 }).world;
    if (signalled) w = applyPromptSignal(w, { nowMs: 1 }).world;
    w = {
      ...w,
      chronicle,
      jinxSeq: w.phase === "cursed" ? jinxSeq : null,
      tombstones: [
        ...w.tombstones,
        ...[...new Set(deadPaths)].map((path, i) => ({
          path: `gone/${path}`,
          tile: { q: 100 + i, r: 100 },
          diedAtEventSeq: i,
          atMs: i,
        })),
      ],
    };
    return w;
  });

const run = { numRuns: 200 };

describe("Property 24: Concealment invariance", () => {
  it("cozyView is identical for a Snapshot and its healthy counterpart, whatever the chronicle, jinxSeq or tombstones", () => {
    fc.assert(
      fc.property(snapshotArb, previousArb, (s, prev) => {
        const ctx = { nowMs: 10 };
        const real = deriveWorldState(s, prev, ctx).world;
        const clean = deriveWorldState(healthy(s), prev, ctx).world;
        expect(cozyView(real, "p")).toEqual(cozyView(clean, "p"));
      }),
      run,
    );
  });

  it("cozyView conceals every problem", () => {
    fc.assert(
      fc.property(snapshotArb, previousArb, (s, prev) => {
        const v = cozyView(deriveWorldState(s, prev, { nowMs: 10 }).world);
        expect(v.mode).toBe("cozy");
        expect(v.citizens.every((c) => c.face === "happy" && !c.redTint && !c.gravestone)).toBe(true);
        expect(v.districts.every((d) => !d.dark && !d.redGlow && !d.lanterns)).toBe(true);
        expect(v.castle).toEqual({ dark: false, whiteEyes: false });
        expect(v.tombstones).toEqual([]);
        expect(v.chronicle).toBeNull();
        expect(v.stats.freedCount).toBeUndefined();
      }),
      run,
    );
  });

  it("view functions do not mutate the world, and deriveWorldState does not depend on view mode", () => {
    fc.assert(
      fc.property(snapshotArb, previousArb, (s, prev) => {
        const ctx = { nowMs: 10 };
        const w1 = deriveWorldState(s, prev, ctx).world;
        const frozen = structuredClone(w1);
        cozyView(w1);
        cursedView(w1);
        cozyView(w1);
        expect(w1).toEqual(frozen);
        const w2 = deriveWorldState(s, prev, ctx).world;
        expect(w2).toEqual(w1);
      }),
      run,
    );
  });

  it("cursedView still shows real state (not concealed) for the same world", () => {
    const s: Snapshot = {
      ...healthy({
        projectName: "p",
        files: [{ path: "a.ts" }],
        omittedFileCount: 0,
        importEdges: [],
        tasks: [],
        testFailures: [],
        secretFindings: [],
      }),
      secretFindings: [{ path: "a.ts", line: 1, pattern: "aws-key" }],
    };
    const w = deriveWorldState(s, initialWorldState(), { nowMs: 0 }).world;
    expect(cursedView(w).citizens[0].gravestone).toBe(true);
    expect(cozyView(w).citizens[0].gravestone).toBe(false);
  });
});
