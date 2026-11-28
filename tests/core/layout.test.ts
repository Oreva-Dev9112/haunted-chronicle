import { describe, expect, it } from "vitest";
import { CASTLE_TILE, folderOf, hexDistance, layoutVillage } from "@core/layout";
import type { Tile } from "@core/types";

const paths = ["src/a.ts", "src/b.ts", "src/c.ts", "lib/x.ts", "README.md", "lib/y.ts"];

describe("layoutVillage", () => {
  it("is order independent and keeps houses off the castle and each other", () => {
    const a = layoutVillage({ paths });
    const b = layoutVillage({ paths: [...paths].reverse() });
    expect([...a.tiles]).toEqual([...b.tiles]);
    const keys = [...a.tiles.values()].map((t) => `${t.q},${t.r}`);
    expect(new Set(keys).size).toBe(paths.length);
    for (const t of a.tiles.values()) expect(hexDistance(t, CASTLE_TILE)).toBeGreaterThan(1);
  });

  it("skips tombstone tiles", () => {
    const base = layoutVillage({ paths });
    const t = base.tiles.get("src/a.ts")!;
    const next = layoutVillage({ paths, tombstoneTiles: [t] });
    for (const n of next.tiles.values()) expect(n).not.toEqual(t);
  });

  it("keeps existing houses when a file is added", () => {
    const before = layoutVillage({ paths });
    const after = layoutVillage({ paths: [...paths, "src/new.ts"], previous: before.tiles });
    for (const [p, t] of before.tiles) expect(after.tiles.get(p)).toEqual(t);
    expect(after.tiles.size).toBe(paths.length + 1);
  });

  const many = (): string[] => {
    const out: string[] = [];
    for (const [f, n] of [["src", 90], ["lib", 70], ["tests", 60], ["docs/a", 45], ["docs/b", 25], [".", 10]] as const)
      for (let i = 0; i < n; i++) out.push(f === "." ? `f${i}.ts` : `${f}/f${i}.ts`);
    return out;
  };

  const connected = (ts: Tile[]): boolean => {
    const set = new Set(ts.map((t) => `${t.q},${t.r}`));
    const seen = new Set<string>([`${ts[0]!.q},${ts[0]!.r}`]);
    const stack = [ts[0]!];
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    while (stack.length) {
      const t = stack.pop()!;
      for (const [dq, dr] of dirs) {
        const k = `${t.q + dq!},${t.r + dr!}`;
        if (set.has(k) && !seen.has(k)) {
          seen.add(k);
          stack.push({ q: t.q + dq!, r: t.r + dr! });
        }
      }
    }
    return seen.size === set.size;
  };

  it("gives each folder a distinct anchor and a connected district; 300 files fit", () => {
    const ps = many();
    expect(ps.length).toBe(300);
    const l = layoutVillage({ paths: ps });
    const anchorKeys = [...l.anchors.values()].map((t) => `${t.q},${t.r}`);
    expect(new Set(anchorKeys).size).toBe(l.anchors.size);
    expect(new Set([...l.tiles.values()].map((t) => `${t.q},${t.r}`)).size).toBe(300);
    const byFolder = new Map<string, Tile[]>();
    for (const [p, t] of l.tiles) {
      expect(hexDistance(t, CASTLE_TILE)).toBeGreaterThan(1);
      byFolder.set(folderOf(p), [...(byFolder.get(folderOf(p)) ?? []), t]);
    }
    for (const ts of byFolder.values()) expect(connected(ts)).toBe(true);
  });

  it("is stable on a repeat run and when replaying previous tiles", () => {
    const ps = many();
    const a = layoutVillage({ paths: ps });
    const b = layoutVillage({ paths: [...ps].reverse() });
    expect([...b.tiles]).toEqual([...a.tiles]);
    const c = layoutVillage({ paths: ps, previous: a.tiles });
    expect([...c.tiles]).toEqual([...a.tiles]);
  });
});
