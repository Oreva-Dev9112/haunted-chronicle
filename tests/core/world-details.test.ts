import { describe, expect, it } from "vitest";
import { folderOf, layoutVillage } from "@core/layout";
import {
  DETAIL_MODELS,
  deriveVillageDetails,
  villageDetailCount,
  type DetailDistrict,
} from "@core/scenery";

function districtsFor(paths: readonly string[]): DetailDistrict[] {
  const layout = layoutVillage({ paths });
  const grouped = new Map<string, string[]>();
  for (const path of paths) {
    const folder = folderOf(path);
    const list = grouped.get(folder) ?? [];
    list.push(path);
    grouped.set(folder, list);
  }
  return [...grouped]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, districtPaths]) => ({
      id,
      seedAnchor: layout.anchors.get(id)!,
      citizenTiles: districtPaths.map((path) => layout.tiles.get(path)!),
    }));
}

describe("deterministic village detail descriptors", () => {
  it("builds dirt paths, sparse fence/bush borders, a well, and an arch-gated Castle approach", () => {
    const paths = [
      "src/web/a.ts",
      "src/web/b.ts",
      "src/web/c.ts",
      "src/server/a.ts",
      "src/server/b.ts",
      "tests/a.test.ts",
    ];
    const details = deriveVillageDetails(districtsFor(paths));
    expect(details.paths.some((path) => path.kind === "lane")).toBe(true);
    expect(details.paths.some((path) => path.kind === "road")).toBe(true);
    expect(details.borders.length).toBeGreaterThan(0);
    expect(details.borders.every((border) => border.model === DETAIL_MODELS.fence || border.model === DETAIL_MODELS.bush)).toBe(true);
    expect(details.courtyardTiles).toHaveLength(7);
    expect(details.models.map((model) => model.model).sort((a, b) => a - b)).toEqual([DETAIL_MODELS.well, DETAIL_MODELS.archGate].sort((a, b) => a - b));
  });

  it("is order independent and keeps the arch gate off house tiles", () => {
    const paths = Array.from({ length: 36 }, (_, index) => `${["src/web", "src/server", "tests"][index % 3]}/f${index}.ts`);
    const a = deriveVillageDetails(districtsFor(paths));
    const b = deriveVillageDetails([...districtsFor(paths)].reverse().map((district) => ({ ...district, citizenTiles: [...district.citizenTiles].reverse() })));
    expect(b).toEqual(a);
    const houses = new Set(districtsFor(paths).flatMap((district) => district.citizenTiles.map((tile) => `${tile.q},${tile.r}`)));
    const gate = a.models.find((model) => model.kind === "archGate")!;
    expect(houses.has(`${gate.tile.q},${gate.tile.r}`)).toBe(false);
  });

  it("keeps a roughly 150-file village under a fixed detail-instance budget", () => {
    const folders = ["src/web", "src/server", "src/core", "src/cli", "src/mcp", "tests", "docs", "scripts", "config", "assets"];
    const paths = Array.from({ length: 150 }, (_, index) => `${folders[index % folders.length]}/file-${index}.ts`);
    const details = deriveVillageDetails(districtsFor(paths));
    // Lanes form a tree per district (houses minus one each) plus one road each; all paths share one mesh.
    expect(details.paths.length).toBeLessThanOrEqual(paths.length);
    expect(details.borders.length).toBeLessThanOrEqual(folders.length * 12);
    expect(details.borders.length + details.models.length).toBeLessThanOrEqual(125);
    expect(villageDetailCount(details)).toBeLessThanOrEqual(paths.length + 125 + details.courtyardTiles.length);
  });
});
