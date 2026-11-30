import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { deriveWorldState } from "@core/world";
import type { Event, Snapshot, WorldState } from "@core/types";

// Feature: haunted-chronicle, Property 21: Birth, death, and tombstone consistency
// For all generated sequences of Snapshots, a "citizen born" Event is emitted only for a path
// absent from the previous Snapshot and present in the new one, after the initial scan; a
// "citizen died" Event is emitted only for a path present in the previous Snapshot and absent
// from the new one; no path from the initial scan ever produces a birth; the Tombstone set at
// any point equals the paths that died during the session and are not currently present;
// re-creating a path removes its Tombstone and records a birth; a rename yields exactly one
// death and one birth.
// **Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 24.9, 21.6**

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// A small universe so paths are deleted, re-created, and renamed often.
const UNIVERSE = [
  "a.ts",
  "b.md",
  "src/a.ts",
  "src/b.ts",
  "src/c.ts",
  "src/ui/d.tsx",
  "lib/e.ts",
  "lib/f.ts",
  "tests/g.test.ts",
  "z.json",
];
const projectFiles = fc.subarray(UNIVERSE);

/**
 * The Snapshot the Scanner would produce for the real file set `files` under a file window of
 * `window` (null means every file fits): the first files in path order, the rest omitted (req 2.5).
 */
function snap(files: readonly string[], window: number | null): Snapshot {
  const sorted = [...files].sort(cmp);
  const kept = window === null ? sorted : sorted.slice(0, window);
  return {
    projectName: "p",
    files: kept.map((path) => ({ path })),
    omittedFileCount: sorted.length - kept.length,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
}

const pathsOf = (events: Event[], type: "citizen_born" | "citizen_died"): string[] =>
  events
    .filter((e) => e.type === type)
    .map((e) => ("path" in e ? (e.path ?? "") : ""))
    .sort(cmp);

const minus = (a: Iterable<string>, b: ReadonlySet<string>): string[] =>
  [...a].filter((p) => !b.has(p)).sort(cmp);

/** Invariants of a single World_State: Tombstones are markers only, on free tiles (req 21.6, 24.7). */
function checkTombstoneInvariants(world: WorldState): void {
  const citizenPaths = new Set(world.citizens.map((c) => c.path));
  const usedTiles = new Set(world.citizens.map((c) => `${c.tile.q},${c.tile.r}`));
  const seen = new Set(world.everSeenPaths);
  for (const t of world.tombstones) {
    expect(citizenPaths.has(t.path)).toBe(false);
    expect(usedTiles.has(`${t.tile.q},${t.tile.r}`)).toBe(false);
    expect(seen.has(t.path)).toBe(true);
  }
}

describe("Property 21: birth, death, and tombstone consistency", () => {
  it("births and deaths match the file changes exactly when every file fits the window", () => {
    fc.assert(
      fc.property(fc.array(projectFiles, { minLength: 1, maxLength: 8 }), (steps) => {
        const initial = deriveWorldState(snap(steps[0]!, null), null, { nowMs: 0 });
        // Initial scan: no events, so no births; a fresh session has no Tombstones (req 24.2, 24.6).
        expect(initial.events).toEqual([]);
        expect(initial.world.tombstones).toEqual([]);

        let world = initial.world;
        let present = new Set(steps[0]);
        const diedEver = new Set<string>();
        for (let i = 1; i < steps.length; i++) {
          const next = new Set(steps[i]);
          const before = new Set(world.tombstones.map((t) => t.path));
          const r = deriveWorldState(snap(steps[i]!, null), world, { nowMs: i });

          // Born exactly when absent before and present now; died exactly when the reverse
          // (req 24.1, 24.3, 24.9). A re-created Tombstone path is among the births (req 24.8).
          expect(pathsOf(r.events, "citizen_born")).toEqual(minus(next, present));
          expect(pathsOf(r.events, "citizen_died")).toEqual(minus(present, next));
          for (const p of before) if (next.has(p)) expect(pathsOf(r.events, "citizen_born")).toContain(p);

          for (const p of minus(present, next)) diedEver.add(p);
          // Tombstones equal the session's dead paths not currently present (req 24.4, 24.5, 24.8).
          expect(r.world.tombstones.map((t) => t.path)).toEqual(minus(diedEver, next));
          checkTombstoneInvariants(r.world);

          world = r.world;
          present = next;
        }
      }),
      { numRuns: 200 },
    );
  });

  it("with a file window, events are sound and paths leaving or entering the window stay silent", () => {
    fc.assert(
      fc.property(
        fc.array(projectFiles, { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 1, max: 6 }),
        (steps, window) => {
          let r = deriveWorldState(snap(steps[0]!, window), null, { nowMs: 0 });
          expect(r.events).toEqual([]);

          let present = new Set(steps[0]);
          // Paths whose latest life Event is a death.
          const diedEvents = new Set<string>();
          for (let i = 1; i < steps.length; i++) {
            const next = new Set(steps[i]);
            const snapshot = snap(steps[i]!, window);
            const inWindow = new Set(snapshot.files.map((f) => f.path));
            const prevWindow = new Set(r.world.citizens.map((c) => c.path));
            const tombstoned = new Set(r.world.tombstones.map((t) => t.path));
            r = deriveWorldState(snapshot, r.world, { nowMs: i });

            // A birth only for a path absent from the previous Snapshot and present in the new one.
            // A file that existed past the window gives no birth on entering it (req 24.1, 24.10),
            // unless it is a dead path that was re-created there unseen (req 24.8).
            for (const p of pathsOf(r.events, "citizen_born")) {
              expect(prevWindow.has(p)).toBe(false);
              expect(inWindow.has(p)).toBe(true);
              if (present.has(p)) expect(tombstoned.has(p)).toBe(true);
              diedEvents.delete(p);
            }
            // A death only for a path in the previous Snapshot whose file was really deleted; a
            // file pushed out of the window gives no death (req 24.3, 24.10).
            for (const p of pathsOf(r.events, "citizen_died")) {
              expect(prevWindow.has(p)).toBe(true);
              expect(next.has(p)).toBe(false);
              diedEvents.add(p);
            }
            // Tombstones come only from death Events and leave when the path is born again.
            expect(r.world.tombstones.map((t) => t.path)).toEqual(minus(diedEvents, inWindow));
            checkTombstoneInvariants(r.world);

            present = next;
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("a rename yields exactly one death and one birth", () => {
    const renameCase = fc
      .tuple(projectFiles, fc.nat(), fc.nat())
      .filter(([files]) => files.length > 0 && files.length < UNIVERSE.length)
      .map(([files, i, j]) => {
        const absent = UNIVERSE.filter((p) => !files.includes(p));
        return { files, from: files[i % files.length]!, to: absent[j % absent.length]! };
      });
    fc.assert(
      fc.property(renameCase, ({ files, from, to }) => {
        const w0 = deriveWorldState(snap(files, null), null, { nowMs: 0 }).world;
        const renamed = files.map((p) => (p === from ? to : p));
        const r = deriveWorldState(snap(renamed, null), w0, { nowMs: 1 });
        const lifeEvents = r.events.filter((e) => e.type === "citizen_born" || e.type === "citizen_died");
        expect(lifeEvents.map((e) => [e.type, "path" in e ? e.path : ""])).toEqual([
          ["citizen_died", from],
          ["citizen_born", to],
        ]);
        expect(r.world.tombstones.map((t) => t.path)).toEqual([from]);
        checkTombstoneInvariants(r.world);
      }),
      { numRuns: 200 },
    );
  });
});
