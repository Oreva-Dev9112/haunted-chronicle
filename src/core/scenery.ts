// Deterministic scenery and water ring around the village (req 5.2-5.4, 5.6, 6.1).
// Pure: depends only on the layout and tombstone tiles. It ignores Phase and View_Mode,
// never touches a house tile, and is seeded by folder-path hash and tile coordinates only.
import { citizenSeed } from "./hash";
import { CASTLE_RADIUS, CASTLE_TILE, folderOf, hexDistance, islandRadiusForFiles } from "./layout";
import type { Layout } from "./layout";
import type { Tile } from "./types";

/** Kit indices used here (see reference/README.md). */
export const SCENERY_MODELS = {
  water: 1,
  hills: 3,
  mountainTrees: 4,
  mountain: 5,
  trees: [27, 28, 29, 30],
  rock: 33,
  fence: 34,
  deadTrees: [35, 36],
} as const;

/** Land extends at least this many tiles past the farthest house or Tombstone. */
export const ISLAND_MARGIN = 1;
/** Number of water tiles outward from the shoreline. */
export const WATER_RING_WIDTH = 3;
/** Tiles this close to the shore (inclusive of the outer ring) count as the island edge. */
const EDGE_BAND = 2;

/**
 * Island radius in tiles: sized from the file count (about half the tiles are houses), and never
 * smaller than the farthest house or Tombstone plus the margin.
 */
export function islandRadiusFor(fileCount: number, farthest: number): number {
  return Math.max(islandRadiusForFiles(fileCount), Math.max(farthest, CASTLE_RADIUS) + ISLAND_MARGIN);
}

export type SceneryKind = "tree" | "hill" | "rock" | "fence";

export interface SceneryItem {
  kind: SceneryKind;
  /** Kit index shown normally. */
  model: number;
  /** Kit index shown when the view model flag `deadTrees` is true (trees only). */
  deadModel?: number;
  tile: Tile;
  /** Nearest district, used to choose living or dead tree variants in the active view. */
  districtId?: string;
  /** Rotation in sixty-degree steps, 0 to 5. */
  rotation: number;
}

export interface Scenery {
  items: SceneryItem[];
  /** Tiles of the water ring (kit model 1), outside all land. */
  water: Tile[];
  /** Hex distance from the Castle of the outermost land tile. */
  islandRadius: number;
}

function mix32(a: number, b: number, c: number): number {
  let h = (a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const key = (t: Tile): string => `${t.q},${t.r}`;

/**
 * Tiny deterministic lift for a land tile. The Castle stays level for its courtyard; every other
 * tile is within ±0.025 world units, far below the kit grass tile's one-unit skirt.
 */
export function tileHeight(tile: Tile): number {
  if (tile.q === 0 && tile.r === 0) return 0;
  const h = mix32(0x6d2b79f5, tile.q, tile.r);
  return ((h % 11) - 5) * 0.005;
}

/** All tiles with hex distance in [from, to] of the centre, in a fixed order. */
function tilesInRange(from: number, to: number): Tile[] {
  const out: Tile[] = [];
  for (let q = -to; q <= to; q++) {
    for (let r = -to; r <= to; r++) {
      const d = hexDistance({ q, r }, CASTLE_TILE);
      if (d >= from && d <= to) out.push({ q, r });
    }
  }
  return out;
}

/** Axial tiles crossed by a straight segment, including both ends. */
function axialLine(from: Tile, to: Tile): Tile[] {
  const n = Math.max(1, hexDistance(from, to));
  const out: Tile[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = from.q + (to.q - from.q) * t;
    const z = from.r + (to.r - from.r) * t;
    const y = -x - z;
    let rx = Math.round(x);
    let ry = Math.round(y);
    let rz = Math.round(z);
    const dx = Math.abs(rx - x);
    const dy = Math.abs(ry - y);
    const dz = Math.abs(rz - z);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy > dz) ry = -rx - rz;
    else rz = -rx - ry;
    void ry;
    const tile = { q: rx, r: rz };
    if (out.length === 0 || key(out[out.length - 1]!) !== key(tile)) out.push(tile);
  }
  return out;
}

export function deriveScenery(layout: Pick<Layout, "anchors" | "tiles">, tombstones: readonly Tile[] = []): Scenery {
  const taken = new Set<string>();
  let farthest = CASTLE_RADIUS;
  for (const t of layout.tiles.values()) {
    taken.add(key(t));
    farthest = Math.max(farthest, hexDistance(t, CASTLE_TILE));
  }
  for (const t of tombstones) {
    taken.add(key(t));
    farthest = Math.max(farthest, hexDistance(t, CASTLE_TILE));
  }

  // Keep free scenery off the courtyard and its roads. The same pure descriptors drive the renderer,
  // so a tree can never grow through a visible path after a rescan.
  const tilesByDistrict = new Map<string, Tile[]>();
  for (const id of layout.anchors.keys()) tilesByDistrict.set(id, []);
  for (const [path, tile] of layout.tiles) {
    const id = folderOf(path);
    const list = tilesByDistrict.get(id) ?? [];
    list.push(tile);
    tilesByDistrict.set(id, list);
  }
  const details = deriveVillageDetails(
    [...layout.anchors].map(([id, seedAnchor]) => ({ id, seedAnchor, citizenTiles: tilesByDistrict.get(id) ?? [] })),
  );
  for (const tile of details.courtyardTiles) taken.add(key(tile));
  for (const model of details.models) taken.add(key(model.tile));
  for (const path of details.paths) for (const tile of axialLine(path.from, path.to)) taken.add(key(tile));

  const islandRadius = islandRadiusFor(layout.tiles.size, farthest);

  // Anchors in a stable order so ties never depend on input order.
  const anchorList = [...layout.anchors].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const districtOf = (tile: Tile): { id: string; seed: number } | undefined => {
    let best: string | undefined;
    let bestD = Infinity;
    for (const [folder, anchor] of anchorList) {
      const d = hexDistance(tile, anchor);
      if (d < bestD) {
        bestD = d;
        best = folder;
      }
    }
    return best === undefined ? undefined : { id: best, seed: citizenSeed(best) };
  };

  const treeAt = (pick: number, tile: Tile, rotation: number, districtId?: string): SceneryItem => ({
    kind: "tree",
    model: SCENERY_MODELS.trees[pick % SCENERY_MODELS.trees.length]!,
    deadModel: SCENERY_MODELS.deadTrees[pick % SCENERY_MODELS.deadTrees.length]!,
    tile,
    rotation,
    districtId,
  });

  const items: SceneryItem[] = [];
  for (const tile of tilesInRange(CASTLE_RADIUS + 1, islandRadius)) {
    if (taken.has(key(tile))) continue;
    const district = districtOf(tile);
    const h = mix32(district?.seed ?? 0, tile.q, tile.r);
    const roll = h % 100;
    const pick = (h >>> 8) % 12;
    const rotation = (h >>> 16) % 6;
    const d = hexDistance(tile, CASTLE_TILE);
    if (d === islandRadius) {
      // Outer land ring: irregular hills, mountains and forest with broad gaps for sight lines.
      if (roll < 26) {
        items.push({ kind: "hill", model: pick % 3 === 0 ? SCENERY_MODELS.mountainTrees : SCENERY_MODELS.mountain, tile, rotation });
      } else if (roll < 40) {
        items.push({ kind: "hill", model: SCENERY_MODELS.hills, tile, rotation });
      } else if (roll < 56) {
        items.push(treeAt(pick, tile, rotation, district?.id));
      }
      continue;
    }
    // Shore band: denser. Everywhere else (between districts, around the castle): lighter.
    const edge = d > islandRadius - EDGE_BAND;
    const treeBelow = edge ? 45 : 28;
    if (roll < treeBelow) items.push(treeAt(pick, tile, rotation));
    else if (roll < treeBelow + (edge ? 8 : 3)) items.push({ kind: "hill", model: SCENERY_MODELS.hills, tile, rotation });
    else if (roll < treeBelow + (edge ? 16 : 9)) items.push({ kind: "rock", model: SCENERY_MODELS.rock, tile, rotation });
    else if (!edge && roll < treeBelow + 12) items.push({ kind: "fence", model: SCENERY_MODELS.fence, tile, rotation });
  }

  const water = tilesInRange(islandRadius + 1, islandRadius + WATER_RING_WIDTH);
  return { items, water, islandRadius };
}

export interface DistrictTreeState {
  id: string;
  dark: boolean;
  sick: boolean;
  freed: boolean;
}

/**
 * Chooses tree models for one active view. At most two trees per dark or sick district become dead;
 * freed and neutral districts always keep living models. Sorting makes the choice independent of
 * descriptor input order.
 */
export function resolveTreeModels(
  items: readonly SceneryItem[],
  districts: readonly DistrictTreeState[],
  deadTreesEnabled: boolean,
): SceneryItem[] {
  const state = new Map(districts.map((d) => [d.id, d]));
  const eligible = [...items]
    .filter((item) => {
      const district = item.districtId ? state.get(item.districtId) : undefined;
      return item.kind === "tree" && item.deadModel !== undefined && district !== undefined && !district.freed && (district.dark || district.sick);
    })
    .sort((a, b) =>
      (a.districtId ?? "").localeCompare(b.districtId ?? "") || a.tile.q - b.tile.q || a.tile.r - b.tile.r || a.rotation - b.rotation,
    );
  const deadKeys = new Set<string>();
  const count = new Map<string, number>();
  if (deadTreesEnabled) {
    for (const item of eligible) {
      const id = item.districtId!;
      const n = count.get(id) ?? 0;
      if (n >= 2) continue;
      deadKeys.add(`${id}|${key(item.tile)}`);
      count.set(id, n + 1);
    }
  }
  return items.map((item) => {
    const dead = item.districtId !== undefined && deadKeys.has(`${item.districtId}|${key(item.tile)}`);
    return dead ? { ...item, model: item.deadModel! } : item;
  });
}

/** Kit models used by the low-cost village detail layer. */
export const DETAIL_MODELS = {
  well: 19,
  bush: 30,
  fence: 34,
  archGate: 46,
} as const;

const DETAIL_DIRS: readonly Tile[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export interface DetailDistrict {
  id: string;
  seedAnchor: Tile;
  citizenTiles: readonly Tile[];
}

export interface DetailSegment {
  kind: "districtPath" | "castleApproach";
  districtId?: string;
  from: Tile;
  to: Tile;
  width: number;
}

export interface BorderDetail {
  districtId: string;
  kind: "fence" | "bush";
  model: number;
  tile: Tile;
  /** Outward edge of the tile, from DETAIL_DIRS, zero through five. */
  edge: number;
  scale: number;
}

export interface DetailModel {
  kind: "well" | "archGate";
  model: number;
  tile: Tile;
  rotation: number;
  scale: number;
}

export interface VillageDetails {
  paths: DetailSegment[];
  borders: BorderDetail[];
  courtyardTiles: Tile[];
  models: DetailModel[];
}

const detailCmp = (a: Tile, b: Tile): number => a.q - b.q || a.r - b.r;

function nearestCastleEdge(anchor: Tile): Tile {
  let current = { ...anchor };
  while (hexDistance(current, CASTLE_TILE) > CASTLE_RADIUS + 1) {
    const options = DETAIL_DIRS.map((d) => ({ q: current.q - d.q, r: current.r - d.r }))
      .filter((t) => hexDistance(t, CASTLE_TILE) < hexDistance(current, CASTLE_TILE))
      .sort((a, b) => hexDistance(a, CASTLE_TILE) - hexDistance(b, CASTLE_TILE) || detailCmp(a, b));
    if (options.length === 0) break;
    current = options[0]!;
  }
  return current;
}

/**
 * Pure, deterministic descriptors for dirt paths, sparse district borders and the Castle courtyard.
 * Border density is bounded per district, so a large project adds houses without adding a draw-call
 * or edge descriptor for every exposed side.
 */
export function deriveVillageDetails(districts: readonly DetailDistrict[]): VillageDetails {
  const ordered = [...districts].sort((a, b) => a.id.localeCompare(b.id));
  const paths: DetailSegment[] = [];
  const borders: BorderDetail[] = [];
  const occupied = new Set<string>();
  for (const d of ordered) for (const tile of d.citizenTiles) occupied.add(key(tile));

  for (const district of ordered) {
    const districtTiles = [...district.citizenTiles].sort(detailCmp);
    const own = new Set(districtTiles.map(key));
    const start = nearestCastleEdge(district.seedAnchor);
    if (key(start) !== key(district.seedAnchor)) {
      paths.push({ kind: "districtPath", districtId: district.id, from: start, to: district.seedAnchor, width: 0.34 });
    }

    const candidates: BorderDetail[] = [];
    for (const tile of districtTiles) {
      for (let edge = 0; edge < DETAIL_DIRS.length; edge++) {
        const dir = DETAIL_DIRS[edge]!;
        const neighbour = { q: tile.q + dir.q, r: tile.r + dir.r };
        if (own.has(key(neighbour)) || hexDistance(neighbour, CASTLE_TILE) <= CASTLE_RADIUS) continue;
        const h = mix32(citizenSeed(district.id), tile.q * 7 + edge, tile.r * 11 - edge);
        const bush = (h & 3) === 0;
        candidates.push({
          districtId: district.id,
          kind: bush ? "bush" : "fence",
          model: bush ? DETAIL_MODELS.bush : DETAIL_MODELS.fence,
          tile,
          edge,
          scale: bush ? 0.28 : 0.55,
        });
      }
    }
    candidates.sort((a, b) => {
      const ah = mix32(citizenSeed(a.districtId), a.tile.q * 7 + a.edge, a.tile.r * 11 - a.edge);
      const bh = mix32(citizenSeed(b.districtId), b.tile.q * 7 + b.edge, b.tile.r * 11 - b.edge);
      return ah - bh || detailCmp(a.tile, b.tile) || a.edge - b.edge;
    });
    const limit = Math.min(10, Math.max(3, Math.ceil(Math.sqrt(Math.max(districtTiles.length, 1)) * 1.5)));
    borders.push(...candidates.slice(0, limit));
  }

  const courtyardTiles = tilesInRange(0, CASTLE_RADIUS).sort(detailCmp);
  const wellTile = { q: -1, r: 1 };
  const preferredGate = { q: 0, r: 2 };
  const ringTwo = tilesInRange(CASTLE_RADIUS + 1, CASTLE_RADIUS + 1).sort((a, b) => {
    const ap = key(a) === key(preferredGate) ? -1 : 0;
    const bp = key(b) === key(preferredGate) ? -1 : 0;
    return ap - bp || detailCmp(a, b);
  });
  const gateTile =
    ringTwo.find((tile) => {
      if (occupied.has(key(tile))) return false;
      const end = { q: tile.q * 2, r: tile.r * 2 };
      return axialLine(tile, end).every((step) => !occupied.has(key(step)));
    }) ?? ringTwo.find((tile) => !occupied.has(key(tile))) ?? preferredGate;
  const approachEnd = { q: gateTile.q * 2, r: gateTile.r * 2 };
  paths.unshift({ kind: "castleApproach", from: gateTile, to: approachEnd, width: 0.58 });

  return {
    paths,
    borders,
    courtyardTiles,
    models: [
      { kind: "well", model: DETAIL_MODELS.well, tile: wellTile, rotation: 0, scale: 0.72 },
      { kind: "archGate", model: DETAIL_MODELS.archGate, tile: gateTile, rotation: 0, scale: 0.42 },
    ],
  };
}

/** Number of detail instances, useful for enforcing a stable large-village budget. */
export function villageDetailCount(details: VillageDetails): number {
  return details.paths.length + details.borders.length + details.courtyardTiles.length + details.models.length;
}
