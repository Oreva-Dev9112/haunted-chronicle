// Kit catalogue and folder-type model mapper (req 4.4, 6.1, 6.2).
// Pure: the result depends only on the folder path and the Citizens' path and seed,
// never on file contents or sickness.
//
// Folder type to model (last path segment, case-insensitive):
//
// | Last folder segment            | Folder type | Landmark model (index) |
// | ------------------------------ | ----------- | ---------------------- |
// | tests, __tests__               | watchtower  | 14                     |
// | server, api, routes            | blacksmith  | 15                     |
// | scripts, build, tools          | lumber mill | 16                     |
// | components, ui, web, pages     | market      | 17                     |
// | data, db, models               | tavern      | 18                     |
// | lib, utils, shared             | well        | 19                     |
// | config                         | windmill    | 20                     |
// | docs                           | church      | 21                     |
// | anything else (including root) | homes       | none                   |
//
// In each District the Citizen with the lowest seed (ties broken by path) uses the
// landmark model of the folder type. Every other Citizen uses a home model (6 to 13)
// taken from its seed-derived `houseModel`. The Castle always uses model 22.

/** Kit indices of `public/models/kit.glb` (see reference/README.md). */
export const KIT = {
  GRASS_TILE: 0,
  WATER_TILE: 1,
  HILLS: 3,
  MOUNTAIN_TREES: 4,
  MOUNTAIN: 5,
  HOME_A_FIRST: 6,
  HOME_A_LAST: 9,
  HOME_B_FIRST: 10,
  HOME_B_LAST: 13,
  WATCHTOWER: 14,
  BLACKSMITH: 15,
  LUMBER_MILL: 16,
  MARKET: 17,
  TAVERN: 18,
  WELL: 19,
  WINDMILL: 20,
  CHURCH: 21,
  CASTLE: 22,
  SCAFFOLDING: 23,
  HALF_BUILT_A: 24,
  HALF_BUILT_B: 25,
  DESTROYED: 26,
  TREE_LARGE: 27,
  TREE_MEDIUM: 28,
  TREE_BIG: 29,
  TREE_SINGLE: 30,
  CLOUD_BIG: 31,
  CLOUD_SMALL: 32,
  ROCK: 33,
  FENCE: 34,
  DEAD_TREE_A: 35,
  DEAD_TREE_B: 36,
  GRAVESTONE: 37,
  GRAVE: 38,
  BROKEN_GRAVE: 39,
  CRYPT: 40,
  BROKEN_FENCE: 41,
  LANTERN: 42,
  JACK_O_LANTERN: 43,
  CANDLES: 44,
  SKULL_CANDLE: 45,
  GRAVEYARD_GATE: 46,
} as const;

/** First and last home model index (home style A and B, four colours each). */
export const HOME_MODEL_MIN = KIT.HOME_A_FIRST;
export const HOME_MODEL_MAX = KIT.HOME_B_LAST;

/** The Castle always uses this model. */
export const CASTLE_MODEL = KIT.CASTLE;

export type FolderType =
  | "watchtower"
  | "blacksmith"
  | "lumber-mill"
  | "market"
  | "tavern"
  | "well"
  | "windmill"
  | "church"
  | "homes";

const SEGMENT_TYPES: Readonly<Record<string, FolderType>> = {
  tests: "watchtower",
  __tests__: "watchtower",
  server: "blacksmith",
  api: "blacksmith",
  routes: "blacksmith",
  scripts: "lumber-mill",
  build: "lumber-mill",
  tools: "lumber-mill",
  components: "market",
  ui: "market",
  web: "market",
  pages: "market",
  data: "tavern",
  db: "tavern",
  models: "tavern",
  lib: "well",
  utils: "well",
  shared: "well",
  config: "windmill",
  docs: "church",
};

/** Landmark kit index per folder type; `homes` has none. */
export const LANDMARK_MODELS: Readonly<Record<Exclude<FolderType, "homes">, number>> = {
  watchtower: KIT.WATCHTOWER,
  blacksmith: KIT.BLACKSMITH,
  "lumber-mill": KIT.LUMBER_MILL,
  market: KIT.MARKET,
  tavern: KIT.TAVERN,
  well: KIT.WELL,
  windmill: KIT.WINDMILL,
  church: KIT.CHURCH,
};

/** Map the last segment of a folder path to a folder type. */
export function classifyFolder(folderPath: string): FolderType {
  const segments = folderPath.split("/").filter((s) => s !== "");
  const last = segments[segments.length - 1];
  if (last === undefined) return "homes";
  return Object.prototype.hasOwnProperty.call(SEGMENT_TYPES, last.toLowerCase())
    ? SEGMENT_TYPES[last.toLowerCase()]!
    : "homes";
}

export interface ModelCitizen {
  path: string;
  seed: number;
  houseModel: number;
}

function lowerSeed(a: { path: string; seed: number }, b: { path: string; seed: number }): boolean {
  return a.seed < b.seed || (a.seed === b.seed && a.path < b.path);
}

function homeModel(houseModel: number): number {
  if (Number.isInteger(houseModel) && houseModel >= HOME_MODEL_MIN && houseModel <= HOME_MODEL_MAX) {
    return houseModel;
  }
  const span = HOME_MODEL_MAX - HOME_MODEL_MIN + 1;
  const n = Number.isFinite(houseModel) ? Math.trunc(houseModel) : 0;
  return HOME_MODEL_MIN + (((n % span) + span) % span);
}

/**
 * Kit index for a Citizen's house. `district` lists every Citizen of the Citizen's District
 * (the Citizen included); the one with the lowest seed (ties by path) gets the landmark.
 */
export function modelFor(
  folderPath: string,
  citizen: ModelCitizen,
  district: readonly { path: string; seed: number }[],
): number {
  const type = classifyFolder(folderPath);
  if (type !== "homes") {
    const isLowest = district.every((c) => c.path === citizen.path || lowerSeed(citizen, c));
    if (isLowest) return LANDMARK_MODELS[type];
  }
  return homeModel(citizen.houseModel);
}
