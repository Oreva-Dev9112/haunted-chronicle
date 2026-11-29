import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CASTLE_RADIUS, CASTLE_TILE, folderOf, hexDistance, layoutVillage } from "@core/layout";
import {
  FENCE_MIN_RUN,
  borderOutside,
  deriveScenery,
  deriveVillageDetails,
  edgeSegment,
  pathPolyline,
  polylineSegmentDistance,
  type DetailDistrict,
} from "@core/scenery";

// Pass 1.6 look: narrow lanes inside districts, one road per district to the Castle square,
// and fences only in connected runs that leave gaps where paths pass.

function districtsFor(paths: readonly string[]): DetailDistrict[] {
  const layout = layoutVillage({ paths });
  const grouped = new Map<string, string[]>();
  for (const path of paths) grouped.set(folderOf(path), [...(grouped.get(folderOf(path)) ?? []), path]);
  return [...grouped]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, list]) => ({ id, seedAnchor: layout.anchors.get(id)!, citizenTiles: list.map((p) => layout.tiles.get(p)!) }));
}

const FOLDERS = ["src/web", "src/server", "src/core", "tests", "docs", "scripts", "assets"];
const projects = fc
  .array(fc.tuple(fc.integer({ min: 0, max: FOLDERS.length - 1 }), fc.integer({ min: 0, max: 999 })), { minLength: 1, maxLength: 60 })
  .map((entries) => [...new Set(entries.map(([f, n]) => `${FOLDERS[f]}/file-${n}.ts`))]);
const key = (t: { q: number; r: number }) => `${t.q},${t.r}`;

describe("village paths", () => {
  it("are narrow, stay inside their district, and give each district exactly one road to the square", () => {
    fc.assert(
      fc.property(projects, (files) => {
        const districts = districtsFor(files);
        const { paths } = deriveVillageDetails(districts);
        for (const district of districts) {
          const own = new Set(district.citizenTiles.map(key));
          const mine = paths.filter((p) => p.districtId === district.id);
          const roads = mine.filter((p) => p.kind === "road");
          const start = district.citizenTiles.some((t) => hexDistance(t, CASTLE_TILE) <= CASTLE_RADIUS);
          expect(roads.length).toBe(start ? 0 : 1);
          for (const road of roads) {
            expect(own.has(key(road.from))).toBe(true);
            expect(hexDistance(road.to, CASTLE_TILE)).toBeLessThanOrEqual(CASTLE_RADIUS);
          }
          for (const lane of mine.filter((p) => p.kind === "lane")) {
            expect(own.has(key(lane.from)) && own.has(key(lane.to))).toBe(true);
          }
          // A tree: houses minus one lanes per district, no spokes.
          expect(mine.filter((p) => p.kind === "lane").length).toBe(Math.max(own.size - 1, 0));
        }
        // Narrow: well under a fifth of a tile (2 world units) wide.
        for (const p of paths) expect(p.width).toBeLessThanOrEqual(0.3);
      }),
      { numRuns: 100 },
    );
  });
});

describe("fences", () => {
  it("come only in contiguous runs of at least three pieces and never cross a path", () => {
    fc.assert(
      fc.property(projects, (files) => {
        const districts = districtsFor(files);
        const details = deriveVillageDetails(districts);
        const runs = new Map<string, typeof details.borders>();
        for (const b of details.borders) {
          const id = `${b.districtId}#${b.run}`;
          runs.set(id, [...(runs.get(id) ?? []), b]);
        }
        const corner = (p: readonly [number, number]) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
        for (const run of runs.values()) {
          expect(run.length).toBeGreaterThanOrEqual(FENCE_MIN_RUN);
          // Contiguous: the pieces' edges form one chain, so at most two corners are used once.
          const uses = new Map<string, number>();
          for (const b of run) for (const c of edgeSegment(b.tile, b.edge)) uses.set(corner(c), (uses.get(corner(c)) ?? 0) + 1);
          expect([...uses.values()].filter((n) => n === 1).length).toBeLessThanOrEqual(2);
          expect(uses.size).toBe(run.length + ([...uses.values()].some((n) => n === 1) ? 1 : 0));
        }
        const lines = details.paths.map((p) => ({ line: pathPolyline(p), half: p.width / 2 }));
        for (const b of details.borders) {
          const [a, c] = edgeSegment(b.tile, b.edge);
          for (const { line, half } of lines) expect(polylineSegmentDistance(line, a, c)).toBeGreaterThan(half);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("are never scattered as single pieces in the open scenery", () => {
    const files = Array.from({ length: 160 }, (_, i) => `${FOLDERS[i % FOLDERS.length]}/f${i}.ts`);
    const layout = layoutVillage({ paths: files });
    const scenery = deriveScenery(layout);
    expect(scenery.items.some((item) => item.kind === "fence")).toBe(false);
    // Trees stay off the outside of every fence piece.
    const trees = new Set(scenery.items.map((item) => key(item.tile)));
    for (const b of deriveVillageDetails(districtsFor(files)).borders) expect(trees.has(key(borderOutside(b)))).toBe(false);
  });
});
