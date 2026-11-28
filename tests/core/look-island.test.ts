import { describe, expect, it } from "vitest";
import { CASTLE_TILE, hexDistance, islandRadiusForFiles, layoutVillage } from "@core/layout";
import { WATER_RING_WIDTH, deriveScenery } from "@core/scenery";

// Prototype numbers from reference/look/Big3.tsx: 136 files, 9 folders, island radius 9,
// districts about 5 tiles from the castle, a 3 tile water ring.
const folders = ["src/pages", "src/components", "src/hooks", "src/api", "src/utils", "src/styles", "src/lib", "tests", "assets"];
const project = (): string[] => {
  const out: string[] = [];
  for (let i = 0; i < 136; i++) out.push(`${folders[i % folders.length]}/f${i}.ts`);
  return out;
};

describe("island sizing from the file count", () => {
  it("gives radius 9 for 136 files, with a floor for tiny projects", () => {
    expect(islandRadiusForFiles(136)).toBe(9);
    expect(islandRadiusForFiles(1)).toBe(5);
  });

  it("packs 136 files in 9 districts close to the castle, about half the island tiles", () => {
    const l = layoutVillage({ paths: project() });
    const s = deriveScenery(l);
    const farthest = Math.max(...[...l.tiles.values()].map((t) => hexDistance(t, CASTLE_TILE)));
    expect(farthest).toBeLessThanOrEqual(s.islandRadius - 1);
    expect(s.islandRadius).toBeLessThanOrEqual(10);
    const islandTiles = 3 * s.islandRadius * (s.islandRadius + 1) + 1;
    const share = l.tiles.size / islandTiles;
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.6);
  });

  it("puts mountains on the outer ring, a 3 wide water ring outside, and never scenery on houses", () => {
    const l = layoutVillage({ paths: project() });
    const s = deriveScenery(l);
    const outer = s.items.filter((i) => hexDistance(i.tile, CASTLE_TILE) === s.islandRadius);
    expect(outer.filter((i) => i.kind === "hill").length).toBeGreaterThan(outer.length / 2);
    const ds = s.water.map((t) => hexDistance(t, CASTLE_TILE));
    expect(Math.min(...ds)).toBe(s.islandRadius + 1);
    expect(Math.max(...ds)).toBe(s.islandRadius + WATER_RING_WIDTH);
    const houses = new Set([...l.tiles.values()].map((t) => `${t.q},${t.r}`));
    for (const i of s.items) expect(houses.has(`${i.tile.q},${i.tile.r}`)).toBe(false);
  });
});
