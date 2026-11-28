// Deterministic scenery and water ring around the village (req 5.2-5.4, 5.6, 6.1).
// Pure: depends only on the layout and tombstone tiles. It ignores Phase and View_Mode,
// never touches a house tile, and is seeded by folder-path hash and tile coordinates only.
import { citizenSeed } from "./hash";
import { CASTLE_RADIUS, CASTLE_TILE, hexDistance, islandRadiusForFiles } from "./layout";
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
  const islandRadius = islandRadiusFor(layout.tiles.size, farthest);

  // Anchors in a stable order so ties never depend on input order.
  const anchorList = [...layout.anchors].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const seedOf = (tile: Tile): number => {
    let best: string | undefined;
    let bestD = Infinity;
    for (const [folder, anchor] of anchorList) {
      const d = hexDistance(tile, anchor);
      if (d < bestD) {
        bestD = d;
        best = folder;
      }
    }
    return best === undefined ? 0 : citizenSeed(best);
  };

  const treeAt = (pick: number, tile: Tile, rotation: number): SceneryItem => ({
    kind: "tree",
    model: SCENERY_MODELS.trees[pick % SCENERY_MODELS.trees.length]!,
    deadModel: SCENERY_MODELS.deadTrees[pick % SCENERY_MODELS.deadTrees.length]!,
    tile,
    rotation,
  });

  const items: SceneryItem[] = [];
  for (const tile of tilesInRange(CASTLE_RADIUS + 1, islandRadius)) {
    if (taken.has(key(tile))) continue;
    const h = mix32(seedOf(tile), tile.q, tile.r);
    const roll = h % 100;
    const pick = (h >>> 8) % 12;
    const rotation = (h >>> 16) % 6;
    const d = hexDistance(tile, CASTLE_TILE);
    if (d === islandRadius) {
      // Outer ring: a broken wall of mountains and hills.
      if (roll < 55) {
        items.push({ kind: "hill", model: pick % 4 === 0 ? SCENERY_MODELS.mountainTrees : SCENERY_MODELS.mountain, tile, rotation });
      } else if (roll < 75) {
        items.push({ kind: "hill", model: SCENERY_MODELS.hills, tile, rotation });
      } else if (roll < 90) {
        items.push(treeAt(pick, tile, rotation));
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
