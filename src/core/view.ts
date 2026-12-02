import { concealDetails, type CitizenDetails } from "./details";
import { citizenSeed } from "./hash";
import type { ChronicleEntry, Tile, Tombstone, WorldState } from "./types";

export type ViewMode = "cozy" | "cursed";
export type Face = "happy" | "sick";
export type Expression = "happy" | "scared" | "sick" | "praying";
export type HouseState = "normal" | "broken" | "scaffold" | "halfBuilt";
export type Decor = "lantern" | "jackOLantern" | "candles";
export type Ambience = "day" | "night";
export type CloudStyle = "white" | "dark";

const DECORS: readonly Decor[] = ["lantern", "jackOLantern", "candles"];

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
  expression: Expression;
  houseState: HouseState;
}

export interface DistrictView {
  id: string;
  citizenPaths: string[];
  seedAnchor: Tile;
  dark: boolean;
  redGlow: boolean;
  lanterns: boolean;
  /** Decoration of a Freed District, chosen by folder-path hash; null otherwise. */
  decor: Decor | null;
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
  /** Present only in the Cursed_View: dead files (tombstones) plus files holding a secret (gravestones). */
  graveCount?: number;
}

export interface VillageViewModel {
  mode: ViewMode;
  citizens: CitizenView[];
  districts: DistrictView[];
  castle: CastleView;
  tombstones: Tombstone[];
  /**
   * Hover-card facts by file path. The Cozy_View holds import counts only; sickness causes and secret lines
   * live in the Cursed_View alone.
   */
  details: CitizenDetails;
  /** Entries shown in the Chronicle panel; null when the panel is not shown. */
  chronicle: ChronicleEntry[] | null;
  stats: StatsCard;
  ambience: Ambience;
  clouds: CloudStyle;
  bats: boolean;
  /** Dark orb with a red ring above the Castle. */
  chronicler: boolean;
  deadTrees: boolean;
  /**
   * The Finished flag of the real world, carried by the Cursed_View only. The scene turns it into the dawn.
   * The Cozy_View is always false so that it stays independent of the real state.
   */
  finished: boolean;
}

/**
 * Project name is not held in WorldState, so the stats card carries a
 * caller-supplied name (defaults to null). This keeps views pure functions
 * of WorldState plus presentation-only input.
 */
export function cozyView(ws: WorldState, projectName: string | null = null, details: CitizenDetails = {}): VillageViewModel {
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
      expression: "happy",
      houseState: "normal",
    })),
    districts: ws.districts.map((d) => ({
      id: d.id,
      citizenPaths: d.citizenPaths,
      seedAnchor: d.seedAnchor,
      dark: false,
      redGlow: false,
      lanterns: false,
      decor: null,
    })),
    castle: { dark: false, whiteEyes: false },
    tombstones: [],
    details: concealDetails(details),
    chronicle: null,
    stats: {
      projectName,
      fileCount: ws.citizens.length,
      districtCount: ws.districts.length,
    },
    ambience: "day",
    clouds: "white",
    bats: false,
    chronicler: false,
    deadTrees: false,
    finished: false,
  };
}

export function cursedView(ws: WorldState, projectName: string | null = null, details: CitizenDetails = {}): VillageViewModel {
  const jinx = ws.jinxSeq;
  // When finished, no Dark or Sick styling is shown (req 13.7).
  const styled = !ws.finished;
  const districts = new Map(ws.districts.map((d) => [d.id, d]));
  return {
    mode: "cursed",
    citizens: ws.citizens.map((c) => {
      const d = districts.get(c.districtId);
      const sick = styled && c.sick;
      let expression: Expression = "happy";
      if (sick) expression = "sick";
      else if (styled && d?.sick) expression = "scared";
      else if (styled && d?.dark) expression = "praying";
      let houseState: HouseState = "normal";
      if (sick) houseState = "broken";
      else if (styled && d?.dark && c.seed % 3 === 0) houseState = c.seed % 2 === 0 ? "scaffold" : "halfBuilt";
      return {
      path: c.path,
      seed: c.seed,
      name: c.name,
      faceVariant: c.faceVariant,
      houseModel: c.houseModel,
      houseColor: c.houseColor,
      districtId: c.districtId,
      tile: c.tile,
      face: sick ? "sick" : "happy",
      redTint: sick,
      gravestone: c.hasGravestone,
      expression,
      houseState,
      };
    }),
    districts: ws.districts.map((d) => ({
      id: d.id,
      citizenPaths: d.citizenPaths,
      seedAnchor: d.seedAnchor,
      dark: styled && d.dark,
      redGlow: styled && d.sick,
      // Finished lights every District with lanterns (req 13.3).
      lanterns: d.freed || ws.finished,
      decor: d.freed || ws.finished ? DECORS[citizenSeed(d.id) % DECORS.length]! : null,
    })),
    castle: { dark: styled && ws.castle.dark, whiteEyes: styled && ws.castle.dark },
    tombstones: ws.tombstones,
    details,
    chronicle: jinx === null ? [] : ws.chronicle.filter((e) => e.seq >= jinx),
    stats: {
      projectName,
      fileCount: ws.citizens.length,
      districtCount: ws.districts.length,
      freedCount: ws.districts.filter((d) => d.freed).length,
      graveCount: ws.tombstones.length + ws.citizens.filter((c) => c.hasGravestone).length,
    },
    ambience: "night",
    clouds: "dark",
    bats: true,
    chronicler: true,
    deadTrees: true,
    finished: ws.finished === true,
  };
}
