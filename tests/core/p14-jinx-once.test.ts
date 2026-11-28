import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  applyPromptSignal,
  deriveWorldState,
  initialWorldState,
} from "@core/world";
import type { Snapshot, WorldState } from "@core/types";

// Feature: haunted-chronicle, Property 14: JINX happens exactly once
// **Validates: Requirements 8.4, 8.7**

const snapshotArb: fc.Arbitrary<Snapshot> = fc
  .uniqueArray(fc.constantFrom("a.ts", "src/b.ts", "src/c.ts", "lib/d.ts", "e.md"))
  .map((paths) => ({
    projectName: "p",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  }));

type Step =
  | { kind: "signal"; nowMs: number }
  | { kind: "derive"; snapshot: Snapshot; nowMs: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("signal" as const), nowMs: fc.nat() }),
  fc.record({
    kind: fc.constant("derive" as const),
    snapshot: snapshotArb,
    nowMs: fc.nat(),
  }),
);

describe("Property 14: JINX happens exactly once", () => {
  it("cozy to cursed exactly once, one first_prompt event, jinxSeq fixed", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 30 }), (steps) => {
        let world: WorldState = initialWorldState();
        expect(world.phase).toBe("cozy");
        expect(world.jinxSeq).toBeNull();

        const firstPrompts: { seq: number }[] = [];
        let transitions = 0;
        let jinxSeqAfter: number | null = null;

        for (const step of steps) {
          const before = world;
          if (step.kind === "signal") {
            const r = applyPromptSignal(world, { nowMs: step.nowMs });
            world = r.world;
            for (const e of r.events) if (e.type === "first_prompt") firstPrompts.push(e);
            if (before.phase === "cursed") {
              expect(r.world).toBe(before);
              expect(r.events).toEqual([]);
            }
          } else {
            world = deriveWorldState(step.snapshot, world, { nowMs: step.nowMs }).world;
          }
          if (before.phase === "cozy" && world.phase === "cursed") {
            transitions++;
            jinxSeqAfter = world.jinxSeq;
          }
          if (world.phase === "cozy") expect(world.jinxSeq).toBeNull();
          if (jinxSeqAfter !== null) expect(world.jinxSeq).toBe(jinxSeqAfter);
        }

        const signalled = steps.some((s) => s.kind === "signal");
        expect(transitions).toBe(signalled ? 1 : 0);
        expect(firstPrompts.length).toBe(signalled ? 1 : 0);
        expect(world.phase).toBe(signalled ? "cursed" : "cozy");
        if (signalled) expect(world.jinxSeq).toBe(firstPrompts[0].seq);
        else expect(world.jinxSeq).toBeNull();

        // A fresh initial state is cozy again.
        expect(initialWorldState().phase).toBe("cozy");
        expect(initialWorldState().jinxSeq).toBeNull();
      }),
      { numRuns: 200 },
    );
  });

  it("applying a signal does not mutate the input world", () => {
    const w = initialWorldState();
    applyPromptSignal(w, { nowMs: 5 });
    expect(w.phase).toBe("cozy");
  });
});
