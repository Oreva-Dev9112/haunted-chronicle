import { describe, it } from "vitest";
import fc from "fast-check";
import { layoutVillage } from "@core/layout";

// Feature: haunted-chronicle, Property 4: Layout stability under addition
// For all Snapshots S and a new file added to S producing S', the tile of every
// house present in both S and S' is unchanged.
// **Validates: Requirements 5.6**

const segment = fc.constantFrom("src", "lib", "tests", "docs", "app", "a", "b", "core", "ui", "x");
const folder = fc.array(segment, { minLength: 0, maxLength: 3 }).map((s) => s.join("/"));
const name = fc.constantFrom("a", "b", "c", "d", "e", "f", "g", "h").chain((n) =>
  fc.constantFrom(".ts", ".md", ".json").map((e) => n + e),
);
const filePath = fc.tuple(folder, name).map(([f, n]) => (f ? `${f}/${n}` : n));
const pathSet = (max: number) => fc.uniqueArray(filePath, { minLength: 0, maxLength: max });

describe("Property 4: layout stability under addition", () => {
  it("adding paths (including new folders) never moves existing houses", () => {
    fc.assert(
      fc.property(pathSet(40), pathSet(25), (base, extra) => {
        const before = layoutVillage({ paths: base });
        const after = layoutVillage({ paths: [...base, ...extra], previous: before.tiles });
        for (const p of base) {
          const a = before.tiles.get(p)!;
          const b = after.tiles.get(p)!;
          if (a.q !== b.q || a.r !== b.r) return false;
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("holds across a chain of additions", () => {
    fc.assert(
      fc.property(fc.array(pathSet(10), { minLength: 2, maxLength: 5 }), (steps) => {
        let paths: string[] = [];
        let prev = layoutVillage({ paths }).tiles;
        for (const step of steps) {
          paths = [...new Set([...paths, ...step])];
          const next = layoutVillage({ paths, previous: prev });
          for (const [p, t] of prev) {
            const n = next.tiles.get(p)!;
            if (n.q !== t.q || n.r !== t.r) return false;
          }
          prev = next.tiles;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});
