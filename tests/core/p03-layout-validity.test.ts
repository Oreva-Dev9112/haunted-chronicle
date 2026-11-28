import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CASTLE_TILE, folderOf, hexDistance, layoutVillage } from "@core/layout";
import type { Tile } from "@core/types";

// Feature: haunted-chronicle, Property 3: Layout validity
// For all Snapshots and Tombstone sets, no two houses occupy the same tile, no house occupies a
// tile held by a Tombstone, and every house's tile lies within its folder's District region.
// **Validates: Requirements 5.3, 5.4, 24.7**

const key = (t: Tile): string => `${t.q},${t.r}`;
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const;

const connected = (ts: Tile[]): boolean => {
  const set = new Set(ts.map(key));
  const seen = new Set<string>([key(ts[0]!)]);
  const stack = [ts[0]!];
  while (stack.length) {
    const t = stack.pop()!;
    for (const [dq, dr] of DIRS) {
      const n = { q: t.q + dq, r: t.r + dr };
      if (set.has(key(n)) && !seen.has(key(n))) {
        seen.add(key(n));
        stack.push(n);
      }
    }
  }
  return seen.size === set.size;
};

const segment = fc.constantFrom("src", "lib", "app", "docs", "core", "ui", "a", "b");
const pathArb = fc
  .tuple(fc.array(segment, { maxLength: 3 }), fc.stringMatching(/^[a-z]{1,6}$/), fc.constantFrom(".ts", ".md", ".tsx"))
  .map(([dirs, name, ext]) => [...dirs, name + ext].join("/"));
const pathsArb = fc.uniqueArray(pathArb, { maxLength: 60 });
const tileArb = fc.record({ q: fc.integer({ min: -9, max: 9 }), r: fc.integer({ min: -9, max: 9 }) });

describe("Property 3: layout validity", () => {
  it("houses never share a tile, avoid tombstones and the castle, and each has a tile", () => {
    fc.assert(
      fc.property(pathsArb, fc.array(tileArb, { maxLength: 40 }), (paths, tombs) => {
        const l = layoutVillage({ paths, tombstoneTiles: tombs });
        expect(l.tiles.size).toBe(paths.length);
        const tombKeys = new Set(tombs.map(key));
        const used = new Set<string>();
        for (const p of paths) {
          const t = l.tiles.get(p)!;
          expect(t).toBeDefined();
          expect(used.has(key(t))).toBe(false);
          used.add(key(t));
          expect(tombKeys.has(key(t))).toBe(false);
          expect(hexDistance(t, CASTLE_TILE)).toBeGreaterThan(1);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("each folder's houses form one connected District region", () => {
    fc.assert(
      fc.property(pathsArb, (paths) => {
        const l = layoutVillage({ paths });
        const byFolder = new Map<string, Tile[]>();
        for (const [p, t] of l.tiles) {
          const f = folderOf(p);
          byFolder.set(f, [...(byFolder.get(f) ?? []), t]);
        }
        for (const ts of byFolder.values()) expect(connected(ts)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("is deterministic for equal inputs", () => {
    fc.assert(
      fc.property(pathsArb, fc.array(tileArb, { maxLength: 10 }), (paths, tombs) => {
        const a = layoutVillage({ paths, tombstoneTiles: tombs });
        const b = layoutVillage({ paths: [...paths].reverse(), tombstoneTiles: tombs });
        expect([...b.tiles]).toEqual([...a.tiles]);
      }),
      { numRuns: 100 },
    );
  });
});
