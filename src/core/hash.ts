// Citizen identity from the project-relative path (req 4.1-4.5).
// Everything here depends on the path only: no clock, no file content, no project root.

export const FACE_VARIANTS = 8;
export const HOUSE_MODEL_MIN = 6;
export const HOUSE_MODEL_COUNT = 8; // kit indices 6..13 (home styles A and B)
export const HOUSE_COLORS = 8;

const FIRST_NAMES = [
  "Ada", "Bram", "Cora", "Dunstan", "Edda", "Fenwick", "Greta", "Hobb",
  "Isolde", "Jasper", "Kestrel", "Lenore", "Morwen", "Nils", "Odette", "Percival",
  "Quill", "Rowan", "Sybil", "Thaddeus", "Ursa", "Viktor", "Wren", "Xanthe",
  "Yorick", "Zelda", "Alder", "Beatrix", "Cedric", "Delphine", "Ewan", "Flora",
];

const LAST_NAMES = [
  "Ashby", "Blackwood", "Crowley", "Dankworth", "Elmsworth", "Fogg", "Graves", "Hollow",
  "Ivory", "Juniper", "Kettle", "Lantern", "Marrow", "Nettle", "Oakes", "Pennywhistle",
  "Quartermain", "Ravensworth", "Sallow", "Thorne", "Underhill", "Vesper", "Wickham", "Yarrow",
];

/** FNV-1a 32-bit hash of the project-relative path. */
export function citizenSeed(path: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Murmur3-style finalizer so each appearance field reads independent bits of the seed. */
function mix(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function citizenName(seed: number): string {
  const first = FIRST_NAMES[mix(seed, 1) % FIRST_NAMES.length]!;
  const last = LAST_NAMES[mix(seed, 2) % LAST_NAMES.length]!;
  return `${first} ${last}`;
}

export function citizenFaceVariant(seed: number): number {
  return mix(seed, 3) % FACE_VARIANTS;
}

/** Home model kit index in 6..13. */
export function citizenHouseModel(seed: number): number {
  return HOUSE_MODEL_MIN + (mix(seed, 4) % HOUSE_MODEL_COUNT);
}

export function citizenHouseColor(seed: number): number {
  return mix(seed, 5) % HOUSE_COLORS;
}

export interface CitizenAppearance {
  seed: number;
  name: string;
  faceVariant: number;
  houseModel: number;
  houseColor: number;
}

/** Appearance and name derived from the path's seed only. */
export function citizenAppearance(path: string): CitizenAppearance {
  const seed = citizenSeed(path);
  return {
    seed,
    name: citizenName(seed),
    faceVariant: citizenFaceVariant(seed),
    houseModel: citizenHouseModel(seed),
    houseColor: citizenHouseColor(seed),
  };
}
