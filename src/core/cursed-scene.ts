import { citizenSeed } from "./hash";
import { CASTLE_RADIUS, CASTLE_TILE, hexDistance } from "./layout";
import { deriveScenery } from "./scenery";
import type { Tile } from "./types";
import type { VillageViewModel } from "./view";

const DIRS: readonly Tile[] = [
  { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 },
  { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
];
export const CURSED_TILE_OVERLAP = 1.012;
export const GRAVE_MODELS = [37, 38, 39, 40, 41, 44, 45, 43] as const;
const key = (tile: Tile): string => `${tile.q},${tile.r}`;
const tileCmp = (a: Tile, b: Tile): number => a.q - b.q || a.r - b.r;
const world = (tile: Tile): readonly [number, number] => [2 * (tile.q + tile.r / 2), Math.sqrt(3) * tile.r];
const hash3 = (a: number, b: number, c: number): number => {
  let h = (a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

export interface CursedDistrictInput {
  id: string;
  seedAnchor: Tile;
  citizenTiles: readonly Tile[];
  dark: boolean;
  sick: boolean;
  freed: boolean;
}
export interface CursedPath { districtId: string; from: Tile; to: Tile; width: number; bend: number }
export interface GroundPatch { tile: Tile; kind: "deadGrass" | "mud"; rotation: number; scale: number }
export interface GraveyardProp { districtId: string; tile: Tile; model: (typeof GRAVE_MODELS)[number]; rotation: number; scale: number; candle: boolean }
export interface MistPatch { districtId: string; x: number; z: number; radius: number; density: number }
export interface WindowDescriptor { path: string; tile: Tile; state: "freed" | "sick" | "dark" | "dim"; flicker: boolean }
export interface CursedSceneDescriptors {
  paths: CursedPath[];
  groundPatches: GroundPatch[];
  props: GraveyardProp[];
  mist: MistPatch[];
  windows: WindowDescriptor[];
}

/** Distance from a point to a line segment in the ground plane. */
export function pointSegmentDistance(tile: Tile, from: Tile, to: Tile): number {
  const [px, pz] = world(tile); const [ax, az] = world(from); const [bx, bz] = world(to);
  const dx = bx - ax; const dz = bz - az; const length2 = dx * dx + dz * dz;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / length2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Internal paths form a deterministic nearest-neighbour tree inside each district. They never emit
 * Castle spokes. A slight seed-derived bend keeps the rendered strips from looking ruler-straight.
 */
export function deriveCursedPaths(districts: readonly CursedDistrictInput[]): CursedPath[] {
  const out: CursedPath[] = [];
  for (const district of [...districts].sort((a, b) => a.id.localeCompare(b.id))) {
    const tiles = [...district.citizenTiles].sort(tileCmp);
    const joined: Tile[] = tiles.length > 0 ? [tiles[0]!] : [];
    for (const tile of tiles.slice(1)) {
      const to = [...joined].sort((a, b) => hexDistance(a, tile) - hexDistance(b, tile) || tileCmp(a, b))[0]!;
      const h = hash3(citizenSeed(district.id), tile.q, tile.r);
      out.push({ districtId: district.id, from: tile, to, width: 0.18, bend: ((h % 401) - 200) / 1000 });
      joined.push(tile);
    }
  }
  return out;
}

/** Sparse cursed-only ground variation. Occupied, tombstone and Castle courtyard tiles stay clear. */
export function deriveGroundPatches(radius: number, occupiedTiles: readonly Tile[], tombstones: readonly Tile[]): GroundPatch[] {
  const blocked = new Set([...occupiedTiles, ...tombstones].map(key));
  const out: GroundPatch[] = [];
  for (let q = -radius; q <= radius; q++) for (let r = -radius; r <= radius; r++) {
    const tile = { q, r };
    if (hexDistance(CASTLE_TILE, tile) > radius || hexDistance(CASTLE_TILE, tile) <= CASTLE_RADIUS + 1 || blocked.has(key(tile))) continue;
    const h = hash3(0x51a7, q, r);
    if (h % 13 !== 0) continue;
    out.push({ tile, kind: h % 5 === 0 ? "mud" : "deadGrass", rotation: h % 6, scale: 0.42 + ((h >>> 8) % 30) / 100 });
  }
  return out;
}

/** Problem-district grave props. Candidates avoid houses, Tombstones, paths and the Castle. */
export function deriveGraveyardProps(
  districts: readonly CursedDistrictInput[],
  allHouseTiles: readonly Tile[],
  tombstones: readonly Tile[],
  paths: readonly CursedPath[],
  claimedTiles: readonly Tile[] = [],
): GraveyardProp[] {
  const blocked = new Set([...allHouseTiles, ...tombstones, ...claimedTiles].map(key));
  const out: GraveyardProp[] = [];
  for (const district of [...districts].sort((a, b) => a.id.localeCompare(b.id))) {
    if ((!district.dark && !district.sick) || district.freed) continue;
    const seed = citizenSeed(district.id);
    const candidates = district.citizenTiles.flatMap((tile) => DIRS.map((d) => ({ q: tile.q + d.q, r: tile.r + d.r })))
      .filter((tile, index, all) => all.findIndex((other) => key(other) === key(tile)) === index)
      .filter((tile) => !blocked.has(key(tile)) && hexDistance(tile, CASTLE_TILE) > CASTLE_RADIUS + 1)
      .filter((tile) => paths.every((path) => pointSegmentDistance(tile, path.from, path.to) > 0.9))
      .sort((a, b) => hash3(seed, a.q, a.r) - hash3(seed, b.q, b.r) || tileCmp(a, b));
    const limit = Math.min(6, Math.max(2, Math.ceil(Math.sqrt(Math.max(1, district.citizenTiles.length)))));
    for (const tile of candidates.slice(0, limit)) {
      const h = hash3(seed, tile.q, tile.r);
      const model = GRAVE_MODELS[h % GRAVE_MODELS.length]!;
      const scale = model === 40 ? 0.24 : model === 43 ? 0.3 : 0.32;
      out.push({ districtId: district.id, tile, model, rotation: h % 6, scale, candle: model === 43 });
      blocked.add(key(tile));
    }
  }
  return out;
}

/** One batched mist patch per dark or sick district, denser where both problems exist. */
export function deriveMist(districts: readonly CursedDistrictInput[]): MistPatch[] {
  return [...districts].filter((district) => district.dark || district.sick).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 24).map((district) => {
    const tiles = district.citizenTiles.length > 0 ? district.citizenTiles : [district.seedAnchor];
    const points = tiles.map(world);
    const x = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const z = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    const radius = Math.max(1.5, ...points.map((point) => Math.hypot(point[0] - x, point[1] - z) + 1));
    return { districtId: district.id, x, z, radius, density: district.dark && district.sick ? 0.2 : 0.12 };
  });
}

/** Window state comes only from the cursed projection. Flicker is rare and path-deterministic. */
export function deriveWindows(view: Pick<VillageViewModel, "citizens" | "districts">): WindowDescriptor[] {
  const district = new Map(view.districts.map((d) => [d.id, d]));
  return view.citizens.map((citizen) => {
    const d = district.get(citizen.districtId);
    const state: WindowDescriptor["state"] = d?.decor !== null ? "freed" : citizen.redTint ? "sick" : d?.dark ? "dark" : "dim";
    return { path: citizen.path, tile: citizen.tile, state, flicker: (citizen.seed % 23 === 0) && (state === "dark" || state === "sick") };
  });
}

export function buildCursedSceneDescriptors(
  view: Pick<VillageViewModel, "citizens" | "districts" | "tombstones">,
  islandRadius: number,
): CursedSceneDescriptors {
  const tileByPath = new Map(view.citizens.map((citizen) => [citizen.path, citizen.tile]));
  const districts: CursedDistrictInput[] = view.districts.map((district) => ({
    id: district.id,
    seedAnchor: district.seedAnchor,
    citizenTiles: district.citizenPaths.flatMap((path) => tileByPath.has(path) ? [tileByPath.get(path)!] : []),
    dark: district.dark,
    sick: district.redGlow,
    freed: district.decor !== null,
  }));
  const houses = view.citizens.map((citizen) => citizen.tile);
  const tombstones = view.tombstones.map((tombstone) => tombstone.tile);
  const paths = deriveCursedPaths(districts);
  const layout = {
    anchors: new Map(districts.map((district) => [district.id, district.seedAnchor])),
    tiles: new Map(view.citizens.map((citizen) => [citizen.path, citizen.tile])),
  };
  const sceneryClaims = deriveScenery(layout, tombstones).items.map((item) => item.tile);
  return {
    paths,
    groundPatches: deriveGroundPatches(islandRadius, houses, tombstones),
    props: deriveGraveyardProps(districts, houses, tombstones, paths, sceneryClaims),
    mist: deriveMist(districts),
    windows: deriveWindows(view as Pick<VillageViewModel, "citizens" | "districts">),
  };
}

export interface CursedRenderBudget { descriptors: number; drawGroups: number; pointLights: number }
/** Stable composition budget: descriptors scale linearly, while batching keeps draw groups fixed. */
export function cursedRenderBudget(scene: CursedSceneDescriptors): CursedRenderBudget {
  const propModels = new Set(scene.props.map((prop) => prop.model)).size;
  return {
    descriptors: scene.paths.length + scene.groundPatches.length + scene.props.length + scene.mist.length + scene.windows.length,
    drawGroups: 6 + propModels,
    pointLights: Math.min(8, scene.windows.filter((window) => window.state === "sick").length) + Math.min(4, scene.props.filter((prop) => prop.candle).length),
  };
}
