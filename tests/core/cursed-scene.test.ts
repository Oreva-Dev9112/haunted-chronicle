import { describe, expect, it } from "vitest";
import {
  CURSED_TILE_OVERLAP,
  GRAVE_MODELS,
  buildCursedSceneDescriptors,
  cursedRenderBudget,
  deriveCursedPaths,
  deriveGraveyardProps,
  deriveGroundPatches,
  deriveMist,
  pointSegmentDistance,
  type CursedDistrictInput,
} from "@core/cursed-scene";
import { layoutVillage } from "@core/layout";
import type { VillageViewModel } from "@core/view";

const tileKey = (tile: { q: number; r: number }) => `${tile.q},${tile.r}`;
const districts: CursedDistrictInput[] = [
  { id: "src/web", seedAnchor: { q: 4, r: -2 }, citizenTiles: [{ q: 4, r: -2 }, { q: 5, r: -2 }, { q: 4, r: -1 }], dark: true, sick: true, freed: false },
  { id: "src/core", seedAnchor: { q: -4, r: 2 }, citizenTiles: [{ q: -4, r: 2 }, { q: -5, r: 2 }], dark: false, sick: false, freed: true },
];

describe("cursed scene pure builders", () => {
  it("overlaps flat ground tops enough to remove adjacent hex seams", () => {
    const apothem = 1.1547 * Math.cos(Math.PI / 6) * CURSED_TILE_OVERLAP;
    expect(apothem * 2).toBeGreaterThan(2);
  });

  it("keeps paths internal and graveyard props bounded, deterministic, and off houses, paths, tombs and freed districts", () => {
    const paths = deriveCursedPaths(districts);
    expect(paths).toHaveLength(3);
    expect(paths.every((path) => path.width <= 0.18)).toBe(true);
    const houses = districts.flatMap((district) => district.citizenTiles);
    const tombs = [{ q: 6, r: -2 }];
    const claimed = [{ q: 3, r: -1 }];
    const props = deriveGraveyardProps(districts, houses, tombs, paths, claimed);
    expect(deriveGraveyardProps(districts, houses, tombs, paths, claimed)).toEqual(props);
    const blocked = new Set([...houses, ...tombs, ...claimed].map(tileKey));
    expect(props.every((prop) => !blocked.has(tileKey(prop.tile)))).toBe(true);
    expect(props.every((prop) => paths.every((path) => pointSegmentDistance(prop.tile, path.from, path.to) > 0.9))).toBe(true);
    expect(props.every((prop) => (GRAVE_MODELS as readonly number[]).includes(prop.model))).toBe(true);
    expect(props.every((prop) => prop.districtId !== "src/core")).toBe(true);
    expect(props.length).toBeLessThanOrEqual(6);
  });

  it("keeps sparse patches clear of houses and tombstones and makes mist thicker where dark and sick overlap", () => {
    const houses = districts.flatMap((district) => district.citizenTiles);
    const tombs = [{ q: 6, r: -2 }];
    const patches = deriveGroundPatches(10, houses, tombs);
    const blocked = new Set([...houses, ...tombs].map(tileKey));
    expect(patches.every((patch) => !blocked.has(tileKey(patch.tile)))).toBe(true);
    expect(patches.length).toBeLessThan(30);
    const mist = deriveMist(districts);
    expect(mist).toHaveLength(1);
    expect(mist[0]).toMatchObject({ districtId: "src/web", density: 0.2 });
  });

  it("keeps a 160-file village inside linear descriptor, fixed draw-group and capped-light bounds", () => {
    const folders = Array.from({ length: 10 }, (_, index) => `src/d${index}`);
    const paths = Array.from({ length: 160 }, (_, index) => `${folders[index % folders.length]}/file-${index}.ts`);
    const layout = layoutVillage({ paths });
    const citizens = paths.map((path, index) => ({
      path, seed: index + 1, name: path, faceVariant: 0, houseModel: 0, houseColor: 0, expression: "sick", houseState: "normal", redTint: true,
      gravestone: false, districtId: folders[index % folders.length]!, tile: layout.tiles.get(path)!,
    }));
    const view = {
      citizens,
      districts: folders.map((id) => ({ id, citizenPaths: paths.filter((path) => path.startsWith(`${id}/`)), seedAnchor: layout.anchors.get(id)!, dark: true, redGlow: true, decor: null })),
      tombstones: [],
    } as unknown as Pick<VillageViewModel, "citizens" | "districts" | "tombstones">;
    const scene = buildCursedSceneDescriptors(view, 14);
    const budget = cursedRenderBudget(scene);
    expect(scene.windows).toHaveLength(160);
    expect(budget.descriptors).toBeLessThanOrEqual(520);
    expect(budget.drawGroups).toBeLessThanOrEqual(14);
    expect(budget.pointLights).toBeLessThanOrEqual(12);
  });
});
