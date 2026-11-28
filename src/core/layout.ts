// Deterministic village layout on an axial hex grid (req 5.1, 5.3-5.6, 24.7).
// Pure: depends only on the paths, tombstone tiles and the previous assignment.
import type { Tile } from "./types";

export const CASTLE_TILE: Tile = { q: 0, r: 0 };
/** Tiles within this hex distance of the centre belong to the Castle. */
export const CASTLE_RADIUS = 1;
/** Ring (hex distance from the centre) on which district anchors are seeded. */
export const ANCHOR_RING_RADIUS = 4;
/** Folder id for files at the project root. */
export const ROOT_FOLDER = ".";

export interface LayoutInput {
  /** Project-relative file paths (any order). */
  paths: readonly string[];
  /** Tiles held by Tombstones; never given to a house. */
  tombstoneTiles?: readonly Tile[];
  /** Tiles from the previous layout, replayed for paths still present. */
  previous?: ReadonlyMap<string, Tile>;
}

export interface Layout {
  castle: Tile;
  /** Anchor tile per folder id, folders in sorted order. */
  anchors: Map<string, Tile>;
  /** House tile per path, paths in sorted order. */
  tiles: Map<string, Tile>;
}

const DIRS: readonly Tile[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

const key = (t: Tile): string => `${t.q},${t.r}`;

export function hexDistance(a: Tile, b: Tile): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? ROOT_FOLDER : path.slice(0, i);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Tiles of the hex ring at `radius`, in a fixed order. */
function ring(radius: number): Tile[] {
  const out: Tile[] = [];
  let t: Tile = { q: -radius, r: radius };
  // Start at the "south-west" corner and walk the six sides.
  for (const d of [DIRS[0]!, DIRS[1]!, DIRS[2]!, DIRS[3]!, DIRS[4]!, DIRS[5]!]) {
    for (let i = 0; i < radius; i++) {
      out.push(t);
      t = { q: t.q + d.q, r: t.r + d.r };
    }
  }
  return out;
}

/** Share of island tiles that hold a house (the prototype fits 136 files on a 271 tile island). */
export const HOUSE_DENSITY = 0.5;
/** Smallest island, in tiles from the centre, so a tiny project still gets a village. */
export const MIN_ISLAND_RADIUS = 5;

/** Island radius in tiles for `files` houses so about HOUSE_DENSITY of the land tiles are houses. */
export function islandRadiusForFiles(files: number): number {
  const tiles = Math.max(1, files) / HOUSE_DENSITY; // a hex island of radius R has 3R(R+1)+1 tiles
  const r = Math.round((-3 + Math.sqrt(9 + 12 * (tiles - 1))) / 6);
  return Math.max(MIN_ISLAND_RADIUS, r);
}

/**
 * Ring radius for `folders` districts and `files` houses. Districts sit just outside the
 * Castle (one free tile between the Castle and the nearest district edge, as in the prototype where
 * 9 districts of about 15 houses sit about 5 tiles out) and the ring is only as wide as the
 * districts need, so they cluster with small gaps.
 */
export function anchorRingRadius(folders: number, files: number): number {
  const n = Math.max(1, folders);
  // A hex blob of k tiles has radius about sqrt(k / 3) - 0.5.
  const blob = Math.max(1, Math.round(Math.sqrt(files / n / 3) - 0.5));
  const nearCastle = CASTLE_RADIUS + 1 + blob;
  // The ring (6R tiles) must give each district about blob + 1 tiles of arc.
  const roomy = Math.ceil((n * blob) / 6);
  return Math.max(ANCHOR_RING_RADIUS, nearCastle, roomy);
}

/** One distinct anchor per folder, spread evenly around the ring by sorted position. */
export function districtAnchors(sortedFolders: readonly string[], files: number): Map<string, Tile> {
  const n = sortedFolders.length;
  const tilesOnRing = ring(anchorRingRadius(n, files));
  const out = new Map<string, Tile>();
  sortedFolders.forEach((f, i) => {
    out.set(f, tilesOnRing[Math.floor((i * tilesOnRing.length) / n)]!);
  });
  return out;
}

export function layoutVillage(input: LayoutInput): Layout {
  const paths = [...new Set(input.paths)].sort(cmp);
  const blocked = new Set<string>(); // tombstones
  for (const t of input.tombstoneTiles ?? []) blocked.add(key(t));
  const owner = new Map<string, string>(); // tile key -> folder
  const tiles = new Map<string, Tile>();

  const isBlocked = (t: Tile): boolean =>
    hexDistance(t, CASTLE_TILE) <= CASTLE_RADIUS || blocked.has(key(t));
  const isFree = (t: Tile): boolean => !isBlocked(t) && !owner.has(key(t));

  const folders = [...new Set(paths.map(folderOf))].sort(cmp);
  const anchors = districtAnchors(folders, paths.length);

  // 1. Replay the previous assignment for paths still present (req 5.6).
  const own = new Map<string, Tile[]>(folders.map((f) => [f, []]));
  const pending = new Map<string, string[]>(folders.map((f) => [f, []]));
  for (const p of paths) {
    const f = folderOf(p);
    const prev = input.previous?.get(p);
    if (prev && !isBlocked(prev) && !owner.has(key(prev))) {
      const t = { q: prev.q, r: prev.r };
      owner.set(key(t), f);
      tiles.set(p, t);
      own.get(f)!.push(t);
    } else {
      pending.get(f)!.push(p);
    }
  }

  const neighbours = (t: Tile): Tile[] => DIRS.map((d) => ({ q: t.q + d.q, r: t.r + d.r }));
  /** True when no adjacent tile belongs to another district. */
  const gapped = (t: Tile, f: string): boolean =>
    neighbours(t).every((n) => {
      const o = owner.get(key(n));
      return o === undefined || o === f;
    });
  const better = (a: Tile, b: Tile, anchor: Tile): boolean => {
    const da = hexDistance(a, anchor);
    const db = hexDistance(b, anchor);
    return da !== db ? da < db : a.q !== b.q ? a.q < b.q : a.r < b.r;
  };

  const nearestFree = (anchor: Tile): Tile => {
    const seen = new Set<string>([key(anchor)]);
    const queue: Tile[] = [anchor];
    let fallback: Tile | undefined;
    return (() => {
      for (let head = 0; head < queue.length; head++) {
        const t = queue[head]!;
        if (isFree(t)) {
          if (gapped(t, "\u0000")) return t;
          fallback ??= t;
        }
        if (fallback && hexDistance(t, anchor) > hexDistance(fallback, anchor) + 1) return fallback;
        for (const n of neighbours(t)) {
          if (!seen.has(key(n))) {
            seen.add(key(n));
            queue.push(n);
          }
        }
      }
      return fallback!;
    })();
  };

  const claim = (f: string): Tile => {
    const anchor = anchors.get(f)!;
    const mine = own.get(f)!;
    if (mine.length === 0) return nearestFree(anchor);
    let best: Tile | undefined;
    let bestGap: Tile | undefined;
    const seen = new Set<string>();
    for (const t of mine) {
      for (const n of neighbours(t)) {
        const k = key(n);
        if (seen.has(k) || !isFree(n)) continue;
        seen.add(k);
        if (!best || better(n, best, anchor)) best = n;
        if (gapped(n, f) && (!bestGap || better(n, bestGap, anchor))) bestGap = n;
      }
    }
    return bestGap ?? best ?? nearestFree(anchor);
  };

  // 2. Grow all districts together, one tile per district per round.
  let remaining = [...pending.values()].reduce((n, l) => n + l.length, 0);
  while (remaining > 0) {
    for (const f of folders) {
      const queue = pending.get(f)!;
      if (queue.length === 0) continue;
      const tile = claim(f);
      const p = queue.shift()!;
      owner.set(key(tile), f);
      tiles.set(p, tile);
      own.get(f)!.push(tile);
      remaining--;
    }
  }

  const sorted = new Map<string, Tile>();
  for (const p of paths) sorted.set(p, tiles.get(p)!);
  return { castle: CASTLE_TILE, anchors, tiles: sorted };
}
