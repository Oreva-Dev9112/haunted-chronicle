import type { ChronicleEntry, Tile, Tombstone, WorldState } from "./types";

export type ViewMode = "cozy" | "cursed";
export type Face = "happy" | "sick";

export interface CitizenView {
  path: string;
  seed: number;
  name: string;
  faceVariant: number;
  houseModel: number;
  houseColor: number;
  districtId: string;
  tile: Tile;
  face: Face;
  redTint: boolean;
  gravestone: boolean;
}

export interface DistrictView {
  id: string;
  citizenPaths: string[];
  seedAnchor: Tile;
  dark: boolean;
  redGlow: boolean;
  lanterns: boolean;
}

export interface CastleView {
  dark: boolean;
  whiteEyes: boolean;
}

export interface StatsCard {
  projectName: string | null;
  fileCount: number;
  districtCount: number;
  /** Present only in the Cursed_View. */
  freedCount?: number;
}

export interface VillageViewModel {
  mode: ViewMode;
  citizens: CitizenView[];
  districts: DistrictView[];
  castle: CastleView;
  tombstones: Tombstone[];
  /** Entries shown in the Chronicle panel; null when the panel is not shown. */
  chronicle: ChronicleEntry[] | null;
  stats: StatsCard;
}

/**
 * Project name is not held in WorldState, so the stats card carries a
 * caller-supplied name (defaults to null). This keeps views pure functions
 * of WorldState plus presentation-only input.
 */
export function cozyView(ws: WorldState, projectName: string | null = null): VillageViewModel {
  return {
    mode: "cozy",
    citizens: ws.citizens.map((c) => ({
      path: c.path,
      seed: c.seed,
      name: c.name,
      faceVariant: c.faceVariant,
      houseModel: c.houseModel,
      houseColor: c.houseColor,
      districtId: c.districtId,
      tile: c.tile,
      face: "happy",
      redTint: false,
      gravestone: false,
    })),
    districts: ws.districts.map((d) => ({
      id: d.id,
      citizenPaths: d.citizenPaths,
      seedAnchor: d.seedAnchor,
      dark: false,
      redGlow: false,
      lanterns: false,
    })),
    castle: { dark: false, whiteEyes: false },
    tombstones: [],
    chronicle: null,
    stats: {
      projectName,
      fileCount: ws.citizens.length,
      districtCount: ws.districts.length,
    },
  };
}

export function cursedView(ws: WorldState, projectName: string | null = null): VillageViewModel {
  const jinx = ws.jinxSeq;
  return {
    mode: "cursed",
    citizens: ws.citizens.map((c) => ({
      path: c.path,
      seed: c.seed,
      name: c.name,
      faceVariant: c.faceVariant,
      houseModel: c.houseModel,
      houseColor: c.houseColor,
      districtId: c.districtId,
      tile: c.tile,
      face: c.sick ? "sick" : "happy",
      redTint: c.sick,
      gravestone: c.hasGravestone,
    })),
    districts: ws.districts.map((d) => ({
      id: d.id,
      citizenPaths: d.citizenPaths,
      seedAnchor: d.seedAnchor,
      dark: d.dark,
      redGlow: d.sick,
      lanterns: d.freed,
    })),
    castle: { dark: ws.castle.dark, whiteEyes: ws.castle.dark },
    tombstones: ws.tombstones,
    chronicle: jinx === null ? [] : ws.chronicle.filter((e) => e.seq >= jinx),
    stats: {
      projectName,
      fileCount: ws.citizens.length,
      districtCount: ws.districts.length,
      freedCount: ws.districts.filter((d) => d.freed).length,
    },
  };
}
