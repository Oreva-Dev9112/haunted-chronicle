import { describe, expect, it } from "vitest";
import { CASTLE_TILE, hexDistance, islandRadiusForFiles, layoutVillage } from "@core/layout";
import { WATER_RING_WIDTH, deriveScenery, resolveTreeModels, tileHeight, type SceneryItem } from "@core/scenery";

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

describe("ground height and district tree rules", () => {
  it("keeps deterministic tile lifts within ±0.025 and the castle courtyard level", () => {
    expect(tileHeight(CASTLE_TILE)).toBe(0);
    for (let q = -30; q <= 30; q++) {
      for (let r = -30; r <= 30; r++) {
        const tile = { q, r };
        expect(tileHeight(tile)).toBe(tileHeight({ ...tile }));
        expect(Math.abs(tileHeight(tile))).toBeLessThanOrEqual(0.025);
      }
    }
  });

  it("uses at most two dead trees only in dark or sick districts and leaves freed trees living", () => {
    const tree = (districtId: string, q: number): SceneryItem => ({
      kind: "tree",
      model: 27 + (q % 4),
      deadModel: 35 + (q % 2),
      districtId,
      tile: { q, r: 8 },
      rotation: q % 6,
    });
    const items = [0, 1, 2, 3].flatMap((q) => [tree("dark", q), tree("sick", q + 10), tree("freed", q + 20), tree("clean", q + 30)]);
    const states = [
      { id: "dark", dark: true, sick: false, freed: false },
      { id: "sick", dark: false, sick: true, freed: false },
      { id: "freed", dark: false, sick: false, freed: true },
      { id: "clean", dark: false, sick: false, freed: false },
    ];
    const out = resolveTreeModels(items, states, true);
    const dead = out.filter((item) => item.model === 35 || item.model === 36);
    expect(dead.filter((item) => item.districtId === "dark")).toHaveLength(2);
    expect(dead.filter((item) => item.districtId === "sick")).toHaveLength(2);
    expect(dead.some((item) => item.districtId === "freed" || item.districtId === "clean")).toBe(false);
    const reversed = resolveTreeModels([...items].reverse(), states, true);
    expect(new Set(reversed.filter((item) => item.model >= 35).map((item) => `${item.districtId}:${item.tile.q},${item.tile.r}`))).toEqual(
      new Set(dead.map((item) => `${item.districtId}:${item.tile.q},${item.tile.r}`)),
    );
  });
});