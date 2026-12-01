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
  for (const path of details.paths) {
    const legs: [Tile, Tile][] = path.via ? [[path.from, path.via], [path.via, path.to]] : [[path.from, path.to]];
    for (const [a, b] of legs) for (const tile of axialLine(a, b)) taken.add(key(tile));
  }
  // A fence stands on the edge between its house tile and the outside tile: keep trees off that side.
  for (const border of details.borders) taken.add(key(borderOutside(border)));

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
    // No loose fence pieces here: fences only appear as connected runs (deriveVillageDetails).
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

/**
 * A narrow dirt path. A `lane` joins two houses of one district; a `road` is the district's single
 * way to the Castle square, through the `via` tile on the square's outer ring.
 */
export interface VillagePath {
  kind: "lane" | "road";
  districtId: string;
  from: Tile;
  to: Tile;
  /** Waypoint (roads only): the ring tile just outside the square, where the arch gate may stand. */
  via?: Tile;
  width: number;
  /** Sideways offset of the curve midpoint in world units (signed), so paths wind instead of running ruler-straight. */
  bend: number;
}
/** Older name for a path descriptor. */
export type DetailSegment = VillagePath;

export const LANE_WIDTH = 0.18;
export const ROAD_WIDTH = 0.28;
export const MAX_PATH_BEND = 0.35;
/** Curve samples per path (the renderer draws exactly these points). */
export const PATH_SAMPLES = 8;

export interface BorderDetail {
  districtId: string;
  kind: "fence" | "bush";
  model: number;
  tile: Tile;
  /** Outward edge of the tile, from DETAIL_DIRS, zero through five. */
  edge: number;
  scale: number;
  /** Index of the connected fence run within its district. */
  run?: number;
}

export interface DetailModel {
  kind: "well" | "archGate";
  model: number;
  tile: Tile;
  rotation: number;
  scale: number;
}

export interface VillageDetails {
  paths: VillagePath[];
  borders: BorderDetail[];
  courtyardTiles: Tile[];
  models: DetailModel[];
}

const detailCmp = (a: Tile, b: Tile): number => a.q - b.q || a.r - b.r;
const SQRT3 = Math.sqrt(3);
type P2 = readonly [number, number];

/** Axial tile to world x/z (pointy-top, tile width 2); the same mapping as src/web/scene/tiles.ts. */
export function tileWorld(t: Tile): [number, number] {
  return [2 * (t.q + t.r / 2), SQRT3 * t.r];
}

/** Greedy walk from `from` toward the Castle until the hex distance is at most `stopAt`. */
function stepToward(from: Tile, stopAt: number): Tile {
  let current = { ...from };
  while (hexDistance(current, CASTLE_TILE) > stopAt) {
    const options = DETAIL_DIRS.map((d) => ({ q: current.q - d.q, r: current.r - d.r }))
      .filter((t) => hexDistance(t, CASTLE_TILE) < hexDistance(current, CASTLE_TILE))
      .sort((a, b) => hexDistance(a, CASTLE_TILE) - hexDistance(b, CASTLE_TILE) || detailCmp(a, b));
    if (options.length === 0) break;
    current = options[0]!;
  }
  return current;
}

const bendOf = (h: number): number => ((h % 701) - 350) / 1000;

/**
 * Lanes form a deterministic nearest-neighbour tree inside each district (no spokes across the
 * island), plus exactly one road per district from its house nearest the Castle to the square.
 */
export function deriveVillagePaths(districts: readonly DetailDistrict[]): VillagePath[] {
  const out: VillagePath[] = [];
  for (const district of [...districts].sort((a, b) => a.id.localeCompare(b.id))) {
    const seed = citizenSeed(district.id);
    const seen = new Set<string>();
    const tiles = [...district.citizenTiles].sort(detailCmp).filter((t) => (seen.has(key(t)) ? false : (seen.add(key(t)), true)));
    const joined: Tile[] = tiles.length > 0 ? [tiles[0]!] : [];
    for (const tile of tiles.slice(1)) {
      const to = [...joined].sort((a, b) => hexDistance(a, tile) - hexDistance(b, tile) || detailCmp(a, b))[0]!;
      out.push({ kind: "lane", districtId: district.id, from: tile, to, width: LANE_WIDTH, bend: bendOf(mix32(seed, tile.q, tile.r)) });
      joined.push(tile);
    }
    const start =
      [...tiles].sort((a, b) => hexDistance(a, CASTLE_TILE) - hexDistance(b, CASTLE_TILE) || detailCmp(a, b))[0] ?? district.seedAnchor;
    const via = stepToward(start, CASTLE_RADIUS + 1);
    const to = stepToward(via, CASTLE_RADIUS);
    if (key(start) === key(to)) continue;
    out.push({
      kind: "road",
      districtId: district.id,
      from: start,
      to,
      via,
      width: ROAD_WIDTH,
      bend: key(start) === key(via) ? 0 : bendOf(mix32(seed ^ 0x2545f491, start.q, start.r)) * 0.6,
    });
  }
  return out;
}

function bezier(a: P2, b: P2, bend: number, samples: number): [number, number][] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return [[a[0], a[1]]];
  // A quadratic curve whose midpoint sits `bend` to the side: the control point is twice as far.
  const cx = (a[0] + b[0]) / 2 + (-dz / length) * bend * 2;
  const cz = (a[1] + b[1]) / 2 + (dx / length) * bend * 2;
  const out: [number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cz + t * t * b[1]]);
  }
  return out;
}

/** Centre line of a path in world x/z: a gentle curve, then (roads) a short straight run into the square. */
export function pathPolyline(path: VillagePath, samples = PATH_SAMPLES): [number, number][] {
  const from = tileWorld(path.from);
  const to = tileWorld(path.to);
  if (!path.via) return bezier(from, to, path.bend, samples);
  const via = tileWorld(path.via);
  const first = bezier(from, via, path.bend, samples);
  return key(path.via) === key(path.to) ? first : [...first, [(via[0] + to[0]) / 2, (via[1] + to[1]) / 2], [to[0], to[1]]];
}

function pointSegDist(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

const orient = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Shortest distance between two segments in the ground plane (0 when they cross). */
export function segmentDistance(a: P2, b: P2, c: P2, d: P2): number {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

/** Distance from a polyline to a segment. */
export function polylineSegmentDistance(line: readonly P2[], a: P2, b: P2): number {
  if (line.length === 1) return pointSegDist(line[0]!, a, b);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, segmentDistance(line[i - 1]!, line[i]!, a, b));
  return best;
}

/** Distance from a tile centre to the drawn path. */
export function pathDistance(tile: Tile, path: VillagePath): number {
  const p = tileWorld(tile);
  return polylineSegmentDistance(pathPolyline(path), p, p);
}

/** Half the length of a hex edge (circumradius 2 / sqrt 3, halved). */
const EDGE_HALF = 1 / SQRT3;

/** World end points of a tile edge (the edge shared with the neighbour in direction `edge`). */
export function edgeSegment(tile: Tile, edge: number): [[number, number], [number, number]] {
  const d = DETAIL_DIRS[((edge % 6) + 6) % 6]!;
  const [ax, az] = tileWorld(tile);
  const [bx, bz] = tileWorld({ q: tile.q + d.q, r: tile.r + d.r });
  const mx = (ax + bx) / 2;
  const mz = (az + bz) / 2;
  const ux = (bx - ax) / 2;
  const uz = (bz - az) / 2;
  return [
    [mx - uz * EDGE_HALF, mz + ux * EDGE_HALF],
    [mx + uz * EDGE_HALF, mz - ux * EDGE_HALF],
  ];
}

/** Where one fence piece lies: the edge midpoint (x, z), the yaw about +y and the edge length. */
export interface FencePose {
  x: number;
  z: number;
  /** Rotation about the vertical axis only; maps local +z onto the edge direction. */
  yaw: number;
  length: number;
}

/**
 * Pose of a fence piece on its hex edge. The piece is a centred model whose length runs along
 * local z; yaw = atan2(dx, dz) turns local +z onto the edge direction, with no pitch or roll.
 */
export function fencePose(border: Pick<BorderDetail, "tile" | "edge">): FencePose {
  const [a, b] = edgeSegment(border.tile, border.edge);
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, yaw: Math.atan2(dx, dz), length: Math.hypot(dx, dz) };
}

/** The tile on the other side of a border edge. */
export function borderOutside(border: Pick<BorderDetail, "tile" | "edge">): Tile {
  const d = DETAIL_DIRS[border.edge]!;
  return { q: border.tile.q + d.q, r: border.tile.r + d.r };
}

export const FENCE_MIN_RUN = 3;
export const FENCE_MAX_RUN = 6;
export const FENCE_MAX_RUNS_PER_DISTRICT = 2;
/** A fence stays at least this far (beyond the path's half width) from every path centre line. */
export const FENCE_PATH_CLEARANCE = 0.15;

interface PathShape {
  line: [number, number][];
  reach: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function shapesOf(paths: readonly VillagePath[]): PathShape[] {
  return paths.map((path) => {
    const line = pathPolyline(path);
    const reach = path.width / 2 + FENCE_PATH_CLEARANCE;
    const xs = line.map((p) => p[0]);
    const zs = line.map((p) => p[1]);
    return { line, reach, minX: Math.min(...xs) - reach, maxX: Math.max(...xs) + reach, minZ: Math.min(...zs) - reach, maxZ: Math.max(...zs) + reach };
  });
}

function crossesPath(a: P2, b: P2, shapes: readonly PathShape[]): boolean {
  const minX = Math.min(a[0], b[0]);
  const maxX = Math.max(a[0], b[0]);
  const minZ = Math.min(a[1], b[1]);
  const maxZ = Math.max(a[1], b[1]);
  for (const s of shapes) {
    if (maxX < s.minX || minX > s.maxX || maxZ < s.minZ || minZ > s.maxZ) continue;
    if (polylineSegmentDistance(s.line, a, b) < s.reach) return true;
  }
  return false;
}

const cornerKey = (p: P2): string => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;

/**
 * Fence runs along a district's outer edge. Edges facing open land (not a house, not the Castle)
 * are chained corner to corner; a path crossing an edge leaves a gap; only runs of at least
 * FENCE_MIN_RUN contiguous pieces are kept, at most FENCE_MAX_RUNS_PER_DISTRICT per district.
 */
function fenceRuns(district: DetailDistrict, occupied: ReadonlySet<string>, shapes: readonly PathShape[]): BorderDetail[] {
  const seed = citizenSeed(district.id);
  const tiles = [...new Map(district.citizenTiles.map((t) => [key(t), t])).values()].sort(detailCmp);
  interface Edge { tile: Tile; edge: number; a: string; b: string; open: boolean }
  const edges: Edge[] = [];
  for (const tile of tiles) {
    for (let edge = 0; edge < DETAIL_DIRS.length; edge++) {
      const outside = borderOutside({ tile, edge });
      if (occupied.has(key(outside)) || hexDistance(outside, CASTLE_TILE) <= CASTLE_RADIUS + 1) continue;
      const [a, b] = edgeSegment(tile, edge);
      edges.push({ tile, edge, a: cornerKey(a), b: cornerKey(b), open: !crossesPath(a, b, shapes) });
    }
  }
  const byCorner = new Map<string, number[]>();
  edges.forEach((e, i) => {
    for (const c of [e.a, e.b]) {
      const list = byCorner.get(c) ?? [];
      list.push(i);
      byCorner.set(c, list);
    }
  });
  const degree = (i: number) => byCorner.get(edges[i]!.a)!.length + byCorner.get(edges[i]!.b)!.length;
  const order = edges.map((_, i) => i).sort((x, y) => degree(x) - degree(y) || x - y);
  const used = new Set<number>();
  const chains: number[][] = [];
  for (const start of order) {
    if (used.has(start)) continue;
    used.add(start);
    const chain = [start];
    for (const forward of [true, false]) {
      let corner = forward ? edges[start]!.b : edges[start]!.a;
      for (;;) {
        const next = byCorner.get(corner)!.find((j) => !used.has(j));
        if (next === undefined) break;
        used.add(next);
        if (forward) chain.push(next);
        else chain.unshift(next);
        corner = edges[next]!.a === corner ? edges[next]!.b : edges[next]!.a;
      }
    }
    chains.push(chain);
  }
  // Split at path gaps, keep long enough runs, and trim long ones to a seeded window.
  const runs: number[][] = [];
  for (const chain of chains) {
    let current: number[] = [];
    for (const i of [...chain, -1]) {
      if (i >= 0 && edges[i]!.open) {
        current.push(i);
        continue;
      }
      if (current.length >= FENCE_MIN_RUN) {
        const extra = current.length - FENCE_MAX_RUN;
        const offset = extra > 0 ? mix32(seed, current[0]!, current.length) % (extra + 1) : 0;
        runs.push(current.slice(offset, offset + FENCE_MAX_RUN));
      }
      current = [];
    }
  }
  const rank = (run: number[]) => mix32(seed, edges[run[0]!]!.tile.q * 7 + edges[run[0]!]!.edge, edges[run[0]!]!.tile.r);
  runs.sort((x, y) => rank(x) - rank(y) || x[0]! - y[0]!);
  return runs.slice(0, FENCE_MAX_RUNS_PER_DISTRICT).flatMap((run, runIndex) =>
    run.map((i) => ({
      districtId: district.id,
      kind: "fence" as const,
      model: DETAIL_MODELS.fence,
      tile: edges[i]!.tile,
      edge: edges[i]!.edge,
      scale: 1,
      run: runIndex,
    })),
  );
}

/**
 * Pure, deterministic descriptors for dirt paths, fence runs and the Castle square. Fence density
 * is bounded per district, so a large project adds houses without a fence for every exposed side.
 */
export function deriveVillageDetails(districts: readonly DetailDistrict[]): VillageDetails {
  const ordered = [...districts].sort((a, b) => a.id.localeCompare(b.id));
  const occupied = new Set<string>();
  for (const d of ordered) for (const tile of d.citizenTiles) occupied.add(key(tile));
  const paths = deriveVillagePaths(ordered);
  const shapes = shapesOf(paths);
  const borders = ordered.flatMap((district) => fenceRuns(district, occupied, shapes));

  const courtyardTiles = tilesInRange(0, CASTLE_RADIUS).sort(detailCmp);
  const wellTile = { q: -1, r: 1 };
  const preferredGate = { q: 0, r: 2 };
  const preferFirst = (a: Tile, b: Tile) => {
    const ap = key(a) === key(preferredGate) ? -1 : 0;
    const bp = key(b) === key(preferredGate) ? -1 : 0;
    return ap - bp || detailCmp(a, b);
  };
  // The arch gate stands where a district road enters the square, never on a house.
  const roadGates = paths
    .flatMap((p) => (p.kind === "road" && p.via && hexDistance(p.via, CASTLE_TILE) === CASTLE_RADIUS + 1 ? [p.via] : []))
    .filter((t) => !occupied.has(key(t)))
    .sort(preferFirst);
  const ringTwo = tilesInRange(CASTLE_RADIUS + 1, CASTLE_RADIUS + 1).sort(preferFirst);
  const gateTile = roadGates[0] ?? ringTwo.find((tile) => !occupied.has(key(tile))) ?? preferredGate;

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
