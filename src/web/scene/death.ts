// Death and revival of a file (task 23.26). Pure: the timelines, who died or came back between two views, the engraved
// name atlas layout, the faint ghost that sometimes sits beside a stone, and where stones and secret graves stand.
// No three, no React, no clock: the scene passes the time in.
import { baseName } from "@core/details";
import { citizenSeed } from "@core/hash";
import { tileHeight } from "@core/scenery";
import type { Tile, Tombstone } from "@core/types";
import type { CitizenView, VillageViewModel } from "@core/view";
import { tileToWorld } from "./tiles";

// ---- Timelines ------------------------------------------------------------------------------------------------------

const smooth = (x: number): number => {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const easeOutCubic = (x: number): number => {
  const t = 1 - clamp01(x);
  return 1 - t * t * t;
};

/** Times of a death, in ms from the moment the file's tombstone appeared. */
export const DEATH = {
  /** The ghost rises and fades. */
  ghostMs: 2000,
  /** The house sinks into the ground. */
  sinkMs: 2000,
  /** The stone starts to rise after the house has sunk, and takes riseMs. */
  riseStartMs: 2200,
  riseMs: 1100,
  /** The candles light when the stone is up. */
  candlesAtMs: 3300,
  /** Everything is over. */
  totalMs: 3500,
  /** The bell tolls once, at the start. */
  bellAtMs: 0,
  /** How far the ghost rises, in house heights. */
  ghostRise: 1.5,
  /** Peak opacity of the ghost. */
  ghostPeak: 0.8,
} as const;

export interface DeathPose {
  /** Height above where the ghost started, in house heights. */
  ghostY: number;
  /** 0..1. */
  ghostAlpha: number;
  /** 0 standing .. 1 fully sunk (down by its own height). */
  houseSink: number;
  /** 0 below the ground .. 1 in place. */
  stoneRise: number;
  /** 1 once the candles burn. */
  candlesOn: 0 | 1;
  /** Ms from the start at which the bell tolls (once). */
  bellAt: number;
}
export const newDeathPose = (): DeathPose => ({ ghostY: 0, ghostAlpha: 0, houseSink: 0, stoneRise: 0, candlesOn: 0, bellAt: DEATH.bellAtMs });

/**
 * The death of a file `tMs` after it died: the ghost rises about 1.5 house heights and fades over 2 s, the house sinks
 * over 2 s (ease-in), then the stone rises (about 1.1 s, fully up by 3.3 s) and the candles light. Reduced motion: no
 * rising, sinking or flicker, so the end state at once (no ghost, the house gone, the stone up, the candles lit).
 */
export function deathSequence(tMs: number, reduced: boolean, out: DeathPose = newDeathPose()): DeathPose {
  out.bellAt = DEATH.bellAtMs;
  if (reduced) {
    out.ghostY = 0;
    out.ghostAlpha = 0;
    out.houseSink = 1;
    out.stoneRise = 1;
    out.candlesOn = 1;
    return out;
  }
  const t = Number.isFinite(tMs) && tMs > 0 ? tMs : 0;
  const g = clamp01(t / DEATH.ghostMs);
  out.ghostY = DEATH.ghostRise * easeOutCubic(g);
  out.ghostAlpha = t >= DEATH.ghostMs ? 0 : DEATH.ghostPeak * smooth(t / 200) * (1 - smooth((t - 300) / (DEATH.ghostMs - 300)));
  const s = clamp01(t / DEATH.sinkMs);
  out.houseSink = s * s;
  out.stoneRise = easeOutCubic((t - DEATH.riseStartMs) / DEATH.riseMs);
  out.candlesOn = t >= DEATH.candlesAtMs ? 1 : 0;
  return out;
}

/** Times of a revival, in ms from the moment the tombstone went away. */
export const REVIVAL = {
  ghostMs: 2000,
  /** The stone sinks away first. */
  stoneSinkMs: 1000,
  /** The house rises back while the ghost comes down. */
  houseStartMs: 600,
  houseMs: 2000,
  totalMs: 2600,
  ghostRise: 1.5,
  ghostPeak: 0.8,
} as const;

export interface RevivalPose {
  /** Height above the house, in house heights; falls to 0. */
  ghostY: number;
  ghostAlpha: number;
  /** 0 below the ground .. 1 standing. */
  houseRise: number;
  /** 0 standing .. 1 sunk away. */
  stoneSink: number;
}
export const newRevivalPose = (): RevivalPose => ({ ghostY: 0, ghostAlpha: 0, houseRise: 0, stoneSink: 0 });

/** The reverse of a death: the stone sinks, the ghost descends into the house and the house rises. Reduced motion: the end state at once. */
export function revivalSequence(tMs: number, reduced: boolean, out: RevivalPose = newRevivalPose()): RevivalPose {
  if (reduced) {
    out.ghostY = 0;
    out.ghostAlpha = 0;
    out.houseRise = 1;
    out.stoneSink = 1;
    return out;
  }
  const t = Number.isFinite(tMs) && tMs > 0 ? tMs : 0;
  out.ghostY = t >= REVIVAL.ghostMs ? 0 : REVIVAL.ghostRise * (1 - smooth(t / REVIVAL.ghostMs));
  out.ghostAlpha = t >= REVIVAL.ghostMs ? 0 : REVIVAL.ghostPeak * smooth(t / 250) * (1 - smooth((t - 1500) / 500));
  out.houseRise = easeOutCubic((t - REVIVAL.houseStartMs) / REVIVAL.houseMs);
  const s = clamp01(t / REVIVAL.stoneSinkMs);
  out.stoneSink = s * s;
  return out;
}

/** How far below the ground a house goes when it sinks, and where it starts when it rises back (the tallest kit house is 1.28). */
export const HOUSE_RISE_DEPTH = 1.5;
const sinkScratch = newDeathPose();
/** 0..1: how far a dying house has sunk `ageMs` after its tombstone appeared (1: gone below the ground). */
export function houseSinkAmount(ageMs: number): number {
  return deathSequence(ageMs, false, sinkScratch).houseSink;
}
const riseScratch = newRevivalPose();
/** 0..1: how far a revived house has risen `ageMs` after its tombstone went away (1 once it stands). */
export function houseRiseAmount(ageMs: number): number {
  return revivalSequence(ageMs, false, riseScratch).houseRise;
}

// ---- Who died, who came back ----------------------------------------------------------------------------------------

export interface DeathEvent {
  path: string;
  tombstone: Tombstone;
  /** The citizen as the previous view had it (its house and tile); null when it was not in the village a moment ago. */
  citizen: CitizenView | null;
}
export interface RevivalEvent {
  path: string;
  /** The tombstone that went away. */
  tombstone: Tombstone;
  /** The citizen that now stands where the house comes back. */
  citizen: CitizenView;
}

/**
 * Tombstones that are new in `curr`. Only between two Cursed views: nothing on the first view, on a Cozy/Cursed Preview
 * switch or on the JINX swap (one of the two is Cozy, which holds no tombstones), and nothing in the Cozy view.
 */
export function detectDeaths(prev: VillageViewModel | null, curr: VillageViewModel | null): DeathEvent[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed" || curr.tombstones.length === 0) return [];
  const before = new Set(prev.tombstones.map((t) => t.path));
  const was = new Map(prev.citizens.map((c) => [c.path, c]));
  return curr.tombstones.filter((t) => !before.has(t.path)).map((t) => ({ path: t.path, tombstone: t, citizen: was.get(t.path) ?? null }));
}

/** Tombstones of `prev` that are gone from `curr` because the path was re-created (a citizen with that path now exists). Cursed to Cursed only. */
export function detectRevivals(prev: VillageViewModel | null, curr: VillageViewModel | null): RevivalEvent[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed" || prev.tombstones.length === 0) return [];
  const now = new Map(curr.citizens.map((c) => [c.path, c]));
  const kept = new Set(curr.tombstones.map((t) => t.path));
  const out: RevivalEvent[] = [];
  for (const t of prev.tombstones) {
    const c = now.get(t.path);
    if (c && !kept.has(t.path)) out.push({ path: t.path, tombstone: t, citizen: c });
  }
  return out;
}

// ---- Where stones stand ---------------------------------------------------------------------------------------------

/** Secret graves stand in the yard beside the house door. */
export const GRAVE_OFFSET: readonly [number, number] = [-0.55, 0.5];
/** Most sequences (ghost and sinking house) that play at once; the rest of a mass deletion show their final state. */
export const MAX_SEQUENCES = 16;

export interface StoneSpot {
  path: string;
  x: number;
  y: number;
  z: number;
  /** Turn about the vertical axis, a few degrees either way so the stones do not stand in a row. */
  yaw: number;
  seed: number;
}

/** Deterministic turn of a stone in [-0.15, 0.15] rad. */
export function stoneYaw(seed: number): number {
  let h = Math.imul((seed | 0) ^ 0x57a1e, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h / 4294967296 - 0.5) * 0.3;
}

const spot = (path: string, tile: Tile, dx: number, dz: number): StoneSpot => {
  const [x, z] = tileToWorld(tile);
  const seed = citizenSeed(path);
  return { path, x: x + dx, y: tileHeight(tile), z: z + dz, yaw: stoneYaw(seed), seed };
};

/** Spots of dead files' stones (at the tile of the house that stood there), in path order. */
export function tombSpots(tombstones: readonly Pick<Tombstone, "path" | "tile">[]): StoneSpot[] {
  return [...tombstones].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((t) => spot(t.path, t.tile, 0, 0));
}

/** Spots of secret graves (citizens that hold a secret), in citizen order. Empty in the Cozy view. */
export function graveSpots(view: Pick<VillageViewModel, "citizens">): StoneSpot[] {
  return view.citizens.filter((c) => c.gravestone).map((c) => spot(c.path, c.tile, GRAVE_OFFSET[0], GRAVE_OFFSET[1]));
}

// ---- Engraved names -------------------------------------------------------------------------------------------------

/** One atlas page holds a cell per stone: the stone's front, then a plain-stone strip for the other faces and an earth strip for the mound. */
export const ATLAS = { cellW: 256, cellH: 360, plainPx: 24, earthPx: 24, maxCols: 8, maxRows: 5 } as const;
export const ATLAS_MAX_CELLS = ATLAS.maxCols * ATLAS.maxRows;

export interface UvRect {
  u0: number;
  v0: number;
  du: number;
  dv: number;
}
export interface AtlasLayout {
  cols: number;
  rows: number;
  /** Pixel size of the page (0 when there is no stone). */
  width: number;
  height: number;
  /** Path of each engraved cell, in cell order (sorted). */
  order: string[];
  /** Per path: its cell's rect. Paths beyond the cap share the last (blank) cell. */
  rects: Map<string, UvRect>;
  /** Stones that got no engraving because the page is full. */
  overflow: number;
  /** The blank cell (only when overflow > 0), else -1. */
  blankCell: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The cell of the cracked stone that every secret grave shares, when the page has one (see `layoutAtlas`). */
export const CRACK_KEY = "\u0000cracked";

/** The set of paths a page is made for: equal for the same set in any order, so the page is rebuilt only when the set changes. */
export function atlasKey(paths: readonly string[]): string {
  return [...new Set(paths)].sort(cmp).join("\n");
}

/** Cells of one page for a set of stones: at most 40 on a 2048 x 1800 page; per-stone rects inside 0..1 that never overlap. */
export function layoutAtlas(paths: readonly string[], withCrack = false): AtlasLayout {
  // The cracked stone of the secret graves is the first cell (its key sorts before every path).
  const unique = [...new Set(withCrack ? [CRACK_KEY, ...paths] : paths)].sort(cmp);
  const full = unique.length > ATLAS_MAX_CELLS;
  const engraved = full ? unique.slice(0, ATLAS_MAX_CELLS - 1) : unique;
  const overflow = unique.length - engraved.length;
  const cells = full ? ATLAS_MAX_CELLS : unique.length;
  const cols = Math.max(1, Math.min(ATLAS.maxCols, cells));
  const rows = cells === 0 ? 0 : Math.ceil(cells / cols);
  const width = cells === 0 ? 0 : cols * ATLAS.cellW;
  const height = rows * ATLAS.cellH;
  const rectOfCell = (i: number): UvRect => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return { u0: (col * ATLAS.cellW) / width, v0: 1 - ((row + 1) * ATLAS.cellH) / height, du: ATLAS.cellW / width, dv: ATLAS.cellH / height };
  };
  const rects = new Map<string, UvRect>();
  engraved.forEach((p, i) => rects.set(p, rectOfCell(i)));
  const blankCell = overflow > 0 ? ATLAS_MAX_CELLS - 1 : -1;
  if (overflow > 0) for (const p of unique.slice(ATLAS_MAX_CELLS - 1)) rects.set(p, rectOfCell(blankCell));
  return { cols, rows, width, height, order: engraved, rects, overflow, blankCell };
}

/** What is engraved for a path: its file name. */
export const engravedName = (path: string): string => baseName(path);

export interface Engraving {
  text: string;
  px: number;
}
/**
 * Fits a name into `widthPx`: the largest size from `maxPx` down to `minPx` (steps of 2) that fits; when even the smallest
 * does not, the name is cut and ends with an ellipsis. `measure(text, px)` is the width of the text at that size.
 */
export function fitEngraving(name: string, measure: (text: string, px: number) => number, widthPx: number, maxPx = 46, minPx = 24): Engraving {
  for (let px = maxPx; px >= minPx; px -= 2) if (measure(name, px) <= widthPx) return { text: name, px };
  let text = name;
  while (text.length > 1 && measure(`${text}…`, minPx) > widthPx) text = text.slice(0, -1);
  return { text: `${text.trimEnd()}…`, px: minPx };
}

// ---- The ghost that sits beside a stone -----------------------------------------------------------------------------

/** Opacity of a seated ghost at its most visible. */
export const SEAT_ALPHA = 0.3;
const SEAT_FADE_MS = 900;

function seatHash(seed: number, k: number): number {
  let h = Math.imul((seed | 0) ^ Math.imul(k, 0x85ebca6b), 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 4294967296;
}
/** How long (ms) a stone's ghost sits per visit, and how often (ms) it comes: from the stone's seed. */
export function seatTimes(seed: number): { sitMs: number; periodMs: number; phaseMs: number } {
  const periodMs = 24_000 + seatHash(seed, 1) * 16_000;
  return { sitMs: 4000 + seatHash(seed, 2) * 2500, periodMs, phaseMs: seatHash(seed, 3) * periodMs };
}
/** Allocation-free form of `seatedGhostAlpha` for a stone whose `seatTimes` are known. */
export function seatAlpha(sitMs: number, periodMs: number, phaseMs: number, tMs: number): number {
  const local = (((tMs + phaseMs) % periodMs) + periodMs) % periodMs;
  if (local >= sitMs) return 0;
  return SEAT_ALPHA * Math.min(smooth(local / SEAT_FADE_MS), smooth((sitMs - local) / SEAT_FADE_MS));
}
/** Opacity (0..SEAT_ALPHA) of the faint ghost beside a stone `tMs` after the scene started: now and then it fades in, sits a few seconds and fades out. */
export function seatedGhostAlpha(seed: number, tMs: number): number {
  const { sitMs, periodMs, phaseMs } = seatTimes(seed);
  return seatAlpha(sitMs, periodMs, phaseMs, tMs);
}
