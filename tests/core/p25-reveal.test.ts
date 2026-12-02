import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyPromptSignal, deriveWorldState, initialWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { Snapshot, WorldState } from "@core/types";

// Feature: haunted-chronicle, Property 25: Reveal equals end state, independent of history
// **Validates: Requirements 8.10, 8.11, 8.12, 7.10, 7.11, 7.12, 15.8**

const PATHS = ["a.ts", "src/b.ts", "src/c.ts", "lib/d.ts", "lib/e.ts", "f.md"];

const snapshotArb: fc.Arbitrary<Snapshot> = fc
  .record({
    paths: fc.uniqueArray(fc.constantFrom(...PATHS)),
    edges: fc.array(
      fc.record({ from: fc.constantFrom(...PATHS), to: fc.constantFrom(...PATHS) }),
      { maxLength: 6 },
    ),
    failing: fc.array(fc.constantFrom(...PATHS), { maxLength: 3 }),
    ticked: fc.array(fc.boolean(), { maxLength: 4 }),
    secrets: fc.array(fc.constantFrom(...PATHS), { maxLength: 2 }),
  })
  .map(({ paths, edges, failing, ticked, secrets }) => {
    const has = (p: string) => paths.includes(p);
    return {
      projectName: "p",
      files: paths.map((path) => ({ path })),
      omittedFileCount: 0,
      importEdges: edges.filter((e) => has(e.from) && has(e.to) && e.from !== e.to),
      tasks: ticked.map((t, i) => ({
        specName: "s",
        line: i + 1,
        text: i % 2 === 0 ? `Task ${i}` : `Task ${i} in src/b.ts`,
        done: t,
        optional: false,
      })),
      testFailures: failing.filter(has).map((file) => ({
        testFile: file,
        message: "m",
        stackFrames: [{ path: file, line: 1 }],
      })),
      secretFindings: secrets
        .filter(has)
        .map((path, i) => ({ path, line: i + 1, pattern: "aws-key" })),
    };
  });

function final(history: Snapshot[], last: Snapshot): WorldState {
  let w = initialWorldState();
  let t = 0;
  for (const s of history) w = deriveWorldState(s, w, { nowMs: t++ }).world;
  w = deriveWorldState(last, w, { nowMs: t++ }).world;
  return w;
}

describe("Property 25: Reveal equals end state, independent of history", () => {
  it("cursed view after the Reveal matches a world derived directly from the final snapshot", () => {
    fc.assert(
      fc.property(
        fc.array(snapshotArb, { maxLength: 6 }),
        snapshotArb,
        (history, last) => {
          const withHistory = applyPromptSignal(final(history, last), { nowMs: 1000 }).world;
          const direct = applyPromptSignal(final([], last), { nowMs: 1000 }).world;

          expect(withHistory.phase).toBe("cursed");
          expect(direct.phase).toBe("cursed");

          const a = cursedView(withHistory, "p");
          const b = cursedView(direct, "p");

          // Real state is shown all at once, regardless of earlier history.
          // Tile positions are stable across history by design (req 5.6), so
          // they are excluded; every state-bearing field must match.
          const noTile = <T extends { tile: unknown }>(c: T) => {
            const { tile: _t, ...rest } = c;
            return rest;
          };
          const noAnchor = <T extends { seedAnchor: unknown }>(d: T) => {
            const { seedAnchor: _s, ...rest } = d;
            return rest;
          };
          expect(a.citizens.map(noTile)).toEqual(b.citizens.map(noTile));
          expect(a.districts.map(noAnchor)).toEqual(b.districts.map(noAnchor));
          expect(a.castle).toEqual(b.castle);
          // Graves count dead files (Tombstones, which are history by design, like `tile`) plus secret graves.
          const { graveCount: ga, ...statsA } = a.stats;
          const { graveCount: gb, ...statsB } = b.stats;
          expect(statsA).toEqual(statsB);
          expect(ga! - a.tombstones.length).toBe(gb! - b.tombstones.length);

          // Chronicle shows only entries from the JINX onward.
          const jinx = withHistory.jinxSeq;
          expect(jinx).not.toBeNull();
          for (const e of a.chronicle ?? []) expect(e.seq).toBeGreaterThanOrEqual(jinx as number);
          for (const e of b.chronicle ?? []) {
            expect(e.seq).toBeGreaterThanOrEqual(direct.jinxSeq as number);
          }
          // Entries written before the JINX exist in the world but are not shown.
          const hidden = withHistory.chronicle.filter((e) => e.seq < (jinx as number));
          for (const e of hidden) expect(a.chronicle).not.toContain(e);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("the cozy view stays concealed and the Reveal is a presentation of the same world", () => {
    fc.assert(
      fc.property(fc.array(snapshotArb, { maxLength: 4 }), snapshotArb, (history, last) => {
        const cozyWorld = final(history, last);
        const cozy = cozyView(cozyWorld, "p");
        expect(cozy.chronicle).toBeNull();
        const cursedWorld = applyPromptSignal(cozyWorld, { nowMs: 5 }).world;
        // The signal does not alter the world's citizens or districts.
        expect(cursedWorld.citizens).toEqual(cozyWorld.citizens);
        expect(cursedWorld.districts).toEqual(cozyWorld.districts);
        expect(cursedWorld.castle).toEqual(cozyWorld.castle);
        // Previewing Cursed before the curse shows the same real state.
        const preview = cursedView(cozyWorld, "p");
        const revealed = cursedView(cursedWorld, "p");
        expect(preview.citizens).toEqual(revealed.citizens);
        expect(preview.districts).toEqual(revealed.districts);
        expect(preview.castle).toEqual(revealed.castle);
      }),
      { numRuns: 100 },
    );
  });
});
