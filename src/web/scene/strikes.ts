import { hyp } from "./hyp";
// Pure storm logic for the cursed night (task 23.17): which strikes happen and when, the flash-rate
// limiter, thunder timing, and the per-frame look of every strike. No three, React, DOM or clock:
// the storm clock (`nowMs`, ms since the storm started) is always passed in.
import type { VillageViewModel } from "@core/view";
import { FIRST_STRIKE_MIN_MS, FLASH_MAX, STRIKE_GAP_MAX_MS, STRIKE_GAP_MIN_MS, boltOpacityAt, stormRandom, strikeTimeMs } from "./weather";

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp01(t);

// ---- Flash-rate cap ------------------------------------------------------------------------

/** Never more than this many flashes start inside any one-second window, whatever their source. */
export const FLASH_CAP = 3;
export const FLASH_WINDOW_MS = 1000;
/** A strike has a second flash this long after the first (as in weather.FLASH_PULSES). */
export const SECOND_FLASH_MS = 240;

/**
 * Places requested flash start times (ms) so that, together with the `recent` accepted flashes, no
 * 1 s window holds more than FLASH_CAP starts. A request that would break the cap is delayed to the
 * first moment it fits; one delayed by more than `maxDelayMs` is dropped. Returns the accepted
 * start times in order (dropped requests are omitted). Accepted times never go back before an
 * earlier accepted flash, so the cap is checked on the trailing window only.
 */
export function limitFlashes(requested: readonly number[], recent: readonly number[], maxDelayMs = Infinity): number[] {
  const accepted = recent.filter(Number.isFinite).sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of [...requested].filter(Number.isFinite).sort((a, b) => a - b)) {
    let at = t;
    if (accepted.length > 0) at = Math.max(at, accepted[accepted.length - 1]!);
    if (accepted.length >= FLASH_CAP) at = Math.max(at, accepted[accepted.length - FLASH_CAP]! + FLASH_WINDOW_MS);
    if (at - t > maxDelayMs) continue;
    accepted.push(at);
    out.push(at);
  }
  return out;
}

/**
 * Places one strike (a first flash at `atMs` and a second SECOND_FLASH_MS later) under the cap.
 * Returns its accepted flash starts: [] when the first flash would be delayed past `maxDelayMs`
 * (the strike is dropped), one entry when only the second flash had to be dropped.
 */
export function placeStrike(atMs: number, recent: readonly number[], maxDelayMs: number): number[] {
  const first = limitFlashes([atMs], recent, maxDelayMs);
  if (first.length === 0) return [];
  const second = limitFlashes([first[0]! + SECOND_FLASH_MS], [...recent, first[0]!], FLASH_WINDOW_MS);
  return [first[0]!, ...second];
}

// ---- Random strike schedule (faster with more rain) -----------------------------------------

/** Hard floor on the gap between random strikes, however hard it rains. */
export const STRIKE_FLOOR_MS = 8000;
/** At full rain the random gap runs from the floor to this. */
export const STRIKE_GAP_MAX_FULL_MS = 15000;

/** Gap range (ms) between random strikes for a rain strength: 15-30 s dry, 8-15 s in the heaviest rain. */
export function strikeGapRange(rain: number): [number, number] {
  const r = clamp01(rain);
  return [Math.max(STRIKE_FLOOR_MS, lerp(STRIKE_GAP_MIN_MS, STRIKE_FLOOR_MS, r)), Math.max(STRIKE_FLOOR_MS, lerp(STRIKE_GAP_MAX_MS, STRIKE_GAP_MAX_FULL_MS, r))];
}

/**
 * Time of random strike `index` given when strike `index - 1` was (`prevMs`) and the rain then.
 * Strike 0 is the existing first-strike time. With rain 0 this reproduces weather.strikeTimeMs exactly.
 */
export function nextRandomStrikeMs(seed: number, index: number, prevMs: number, rain: number): number {
  if (index <= 0) return strikeTimeMs(seed, 0);
  const [lo, hi] = strikeGapRange(rain);
  return prevMs + lo + stormRandom(seed, index, 1) * (hi - lo);
}

// ---- Thunder -------------------------------------------------------------------------------

export const THUNDER_NEAR_MS = 400;
export const THUNDER_FAR_MS = 3000;
/** Distance (world units from the island centre) at which thunder is as late and as quiet as it gets. */
export const THUNDER_FAR_DIST = 50;
/** Delay (ms) from a strike to its thunder: speed-of-sound-like but compressed, 0.4 s near to 3 s far. Monotonic. */
export const thunderDelayMs = (distance: number): number => THUNDER_NEAR_MS + (THUNDER_FAR_MS - THUNDER_NEAR_MS) * clamp01(distance / THUNDER_FAR_DIST);
export const THUNDER_MIN_LOUDNESS = 0.25;
/** Loudness 1 (at the centre) falling to THUNDER_MIN_LOUDNESS far away. Monotonic decreasing. */
export const thunderLoudness = (distance: number): number => 1 - (1 - THUNDER_MIN_LOUDNESS) * clamp01(distance / THUNDER_FAR_DIST);

/** Deeper rolling thunder for one strike: lowpass cutoff, decay, peak gain and the sub-rumbles that follow it. */
export interface DeepThunder {
  cutoffHz: number;
  decaySec: number;
  gain: number;
  /** Each: seconds after the main roll, gain share and cutoff share. */
  rumbles: readonly { afterSec: number; gain: number; cutoff: number }[];
}
export function deepThunder(seed: number, index: number, loudness: number): DeepThunder {
  const l = Math.max(THUNDER_MIN_LOUDNESS, clamp01(loudness));
  return {
    cutoffHz: 80 + stormRandom(seed, index, 5) * 120,
    decaySec: 3.6 + stormRandom(seed, index, 6) * 2,
    gain: (0.6 + stormRandom(seed, index, 7) * 0.3) * l,
    rumbles: [
      { afterSec: 0.7 + stormRandom(seed, index, 21) * 0.3, gain: 0.55 * l, cutoff: 0.8 },
      { afterSec: 1.6 + stormRandom(seed, index, 22) * 0.5, gain: 0.35 * l, cutoff: 0.65 },
    ],
  };
}

// ---- Soft glow (reduced motion) --------------------------------------------------------------

export const SOFT_RISE_MS = 400;
export const SOFT_FALL_MS = 600;
/** Peak of the soft glow, as a flash strength (well under FLASH_MAX). */
export const SOFT_PEAK = 0.3;
/** 0..1 gentle swell for `ageMs` after a strike: a smooth rise over SOFT_RISE_MS and fall over SOFT_FALL_MS. */
export function softGlowAt(ageMs: number): number {
  if (!(ageMs > 0) || ageMs >= SOFT_RISE_MS + SOFT_FALL_MS) return 0;
  return ageMs < SOFT_RISE_MS ? smooth(ageMs / SOFT_RISE_MS) : 1 - smooth((ageMs - SOFT_RISE_MS) / SOFT_FALL_MS);
}

/** Castle eye flare 0..1 for `ageMs` after a strike: a quick spike falling off by about 300 ms. */
export const EYE_FLARE_MS = 300;
export function eyeFlareAt(ageMs: number, reduced: boolean): number {
  if (reduced) return softGlowAt(ageMs);
  if (!(ageMs >= 0) || ageMs >= EYE_FLARE_MS) return 0;
  return ageMs < 40 ? ageMs / 40 : 1 - smooth((ageMs - 40) / (EYE_FLARE_MS - 40));
}

/** Window flash 0..1 for `ageMs` after a strike on that house: bright for 120 ms, gone by 420 ms. */
export const WINDOW_FLASH_MS = 420;
export function windowFlashAt(ageMs: number, reduced: boolean): number {
  if (reduced) return softGlowAt(ageMs);
  if (!(ageMs >= 0) || ageMs >= WINDOW_FLASH_MS) return 0;
  return ageMs < 120 ? 1 : 1 - smooth((ageMs - 120) / (WINDOW_FLASH_MS - 120));
}

/** One flash pulse of a strike: FLASH_MAX for 120 ms. */
const PULSE_MS = 120;

// ---- Targets and newly sick houses ---------------------------------------------------------

/** A bolt strikes within this distance of the house it is for (world units). */
export const SICK_STRIKE_MAX_OFFSET = 0.9;
/** Deterministic ground point near a house (between 0.3 and SICK_STRIKE_MAX_OFFSET away). */
export function sickStrikePoint(seed: number, id: number, houseX: number, houseZ: number): { x: number; z: number } {
  const a = stormRandom(seed, id, 50) * Math.PI * 2;
  const d = 0.3 + stormRandom(seed, id, 51) * (SICK_STRIKE_MAX_OFFSET - 0.3);
  return { x: houseX + Math.cos(a) * d, z: houseZ + Math.sin(a) * d };
}
/**
 * Ground point of a random strike: beyond the island on the side away from the default camera (the
 * camera sits at +z), at a seeded angle, so the bolt shows against the sky behind the village.
 */
export function randomStrikePoint(seed: number, id: number, islandWorldRadius: number): { x: number; z: number } {
  const a = -Math.PI / 2 + (stormRandom(seed, id, 52) - 0.5) * 2;
  const d = Math.max(islandWorldRadius, 4) * (1.1 + stormRandom(seed, id, 53) * 0.5);
  return { x: Math.cos(a) * d, z: Math.sin(a) * d };
}

const isSick = (c: { face: string; expression: string }): boolean => c.face === "sick" || c.expression === "sick";

/**
 * Pure: paths of Citizens that went from healthy to sick between two Cursed views (the mirror of
 * transitions.detectHeals). Nothing when either view is not the Cursed view, so never on the first
 * view, a Cozy/Cursed Preview switch or the JINX swap. Citizens missing from `prev` (new files) and
 * Citizens already sick are not new.
 */
export function detectNewlySick(prev: VillageViewModel | null, curr: VillageViewModel | null): string[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed") return [];
  const healthy = new Set(prev.citizens.filter((c) => !isSick(c)).map((c) => c.path));
  if (healthy.size === 0) return [];
  return curr.citizens.filter((c) => isSick(c) && healthy.has(c.path)).map((c) => c.path);
}

// ---- The director --------------------------------------------------------------------------

export type StrikeKind = "random" | "sick";
export interface Strike {
  id: number;
  kind: StrikeKind;
  /** Accepted flash starts (storm clock ms): one or two. The first is when the bolt appears. */
  flashAt: number[];
  /** Bolt ground point (world) and its distance from the island centre. */
  x: number;
  z: number;
  dist: number;
  /** The newly sick house a "sick" strike is for. */
  path: string | null;
}

/** A sick strike must show within about 1 s of the request (it may be held back by the cap). */
export const SICK_REQUEST_LEAD_MS = 120;
export const SICK_MAX_DELAY_MS = 800;
export const RANDOM_MAX_DELAY_MS = 1500;
/** At most this many sick strikes per update, so a burst of failures cannot queue a long storm. */
export const MAX_SICK_STRIKES_PER_UPDATE = 4;
const KEEP_MS = 2500;

export interface BoltSlot {
  id: number;
  opacity: number;
  x: number;
  z: number;
  /** A strike for a sick house: the bolt reaches the ground. */
  near: boolean;
}
export interface WindowFlash {
  path: string;
  level: number;
}
export interface StormFrame {
  /** 0..FLASH_MAX scene flash (a soft glow up to SOFT_PEAK under reduced motion). */
  flash: number;
  /** Unit direction on the ground plane from the island centre to the strongest strike. */
  dirX: number;
  dirZ: number;
  /** 0..1 castle eye flare. */
  eye: number;
  bolts: BoltSlot[];
  nBolts: number;
  windows: WindowFlash[];
  nWindows: number;
}
export const MAX_BOLTS = 4;
export const MAX_WINDOW_FLASHES = 6;
export function newStormFrame(): StormFrame {
  return {
    flash: 0,
    dirX: 0,
    dirZ: -1,
    eye: 0,
    bolts: Array.from({ length: MAX_BOLTS }, () => ({ id: -1, opacity: 0, x: 0, z: 0, near: false })),
    nBolts: 0,
    windows: Array.from({ length: MAX_WINDOW_FLASHES }, () => ({ path: "", level: 0 })),
    nWindows: 0,
  };
}
export function clearStormFrame(f: StormFrame): StormFrame {
  f.flash = 0;
  f.eye = 0;
  f.nBolts = 0;
  f.nWindows = 0;
  return f;
}

/**
 * Plans and samples strikes. Deterministic from `seed`; every time is passed in (storm clock ms).
 * All flash sources (random, sick) go through `placeStrike`, so the 3-flashes-per-second cap holds.
 */
export class StormDirector {
  strikes: Strike[] = [];
  /** Accepted flash starts, kept for the cap. */
  private accepted: number[] = [];
  private nextId = 0;
  private randomIndex = 0;
  private nextRandomAt: number;

  constructor(readonly seed: number) {
    this.nextRandomAt = nextRandomStrikeMs(seed, 0, 0, 0);
  }

  reset(): void {
    this.strikes.length = 0;
    this.accepted.length = 0;
    this.nextId = 0;
    this.randomIndex = 0;
    this.nextRandomAt = nextRandomStrikeMs(this.seed, 0, 0, 0);
  }

  private add(kind: StrikeKind, flashAt: number[], x: number, z: number, path: string | null): Strike {
    const s: Strike = { id: this.nextId++, kind, flashAt, x, z, dist: Math.hypot(x, z), path };
    this.strikes.push(s);
    this.accepted.push(...flashAt);
    return s;
  }

  /**
   * The storm is not shown (Cozy view, or finished): drop running strikes and keep the next random
   * strike a few seconds away, so returning to the cursed view does not fire one at once.
   */
  idle(nowMs: number): void {
    this.strikes.length = 0;
    if (this.nextRandomAt < nowMs + FIRST_STRIKE_MIN_MS) this.nextRandomAt = nowMs + FIRST_STRIKE_MIN_MS + stormRandom(this.seed, this.randomIndex, 60) * 2000;
  }

  /** A newly sick house at (houseX, houseZ). Returns the strike, or null when the cap dropped it. */
  requestSick(nowMs: number, path: string, houseX: number, houseZ: number): Strike | null {
    this.prune(nowMs);
    const id = this.nextId;
    const flashAt = placeStrike(nowMs + SICK_REQUEST_LEAD_MS, this.accepted, SICK_MAX_DELAY_MS);
    if (flashAt.length === 0) return null;
    const p = sickStrikePoint(this.seed, id, houseX, houseZ);
    return this.add("sick", flashAt, p.x, p.z, path);
  }

  /** Starts the random strike when it is due. `rain` sets the gap to the one after it. Returns the new strike or null. */
  tick(nowMs: number, rain: number, islandWorldRadius: number): Strike | null {
    this.prune(nowMs);
    if (nowMs < this.nextRandomAt) return null;
    const index = this.randomIndex++;
    // A background tab can skip far ahead: do not replay the missed strikes.
    const at = nowMs - this.nextRandomAt > RANDOM_MAX_DELAY_MS ? nowMs : this.nextRandomAt;
    this.nextRandomAt = nextRandomStrikeMs(this.seed, this.randomIndex, at, rain);
    const flashAt = placeStrike(at, this.accepted, RANDOM_MAX_DELAY_MS);
    if (flashAt.length === 0) return null;
    const p = randomStrikePoint(this.seed, this.nextId, islandWorldRadius);
    return this.add("random", flashAt, p.x, p.z, null);
  }

  /** Drops finished strikes and old flash times in place (no allocation). */
  private prune(nowMs: number): void {
    let n = 0;
    for (const s of this.strikes) if (nowMs - s.flashAt[s.flashAt.length - 1]! < KEEP_MS) this.strikes[n++] = s;
    this.strikes.length = n;
    n = 0;
    for (const t of this.accepted) if (nowMs - t < 2 * FLASH_WINDOW_MS) this.accepted[n++] = t;
    this.accepted.length = n;
  }

  /** Looks of every strike at `nowMs`. Writes into `out` and allocates nothing. */
  sample(nowMs: number, reduced: boolean, out: StormFrame): StormFrame {
    clearStormFrame(out);
    let best = 0;
    for (const s of this.strikes) {
      const first = s.flashAt[0]!;
      const age = nowMs - first;
      let flash = 0;
      if (reduced) flash = SOFT_PEAK * softGlowAt(age);
      else for (const t of s.flashAt) if (nowMs >= t && nowMs < t + PULSE_MS) flash = FLASH_MAX;
      if (flash > out.flash) out.flash = flash;
      if (flash > best) {
        best = flash;
        const d = hyp(s.x, s.z);
        if (d > 1e-6) {
          out.dirX = s.x / d;
          out.dirZ = s.z / d;
        }
      }
      const eye = eyeFlareAt(age, reduced);
      if (eye > out.eye) out.eye = eye;
      if (!reduced && out.nBolts < MAX_BOLTS) {
        const o = boltOpacityAt(age);
        if (o > 0) {
          const slot = out.bolts[out.nBolts++]!;
          slot.id = s.id;
          slot.opacity = o;
          slot.x = s.x;
          slot.z = s.z;
          slot.near = s.kind === "sick";
        }
      }
      if (s.path !== null && out.nWindows < MAX_WINDOW_FLASHES) {
        const level = windowFlashAt(age, reduced);
        if (level > 0) {
          const w = out.windows[out.nWindows++]!;
          w.path = s.path;
          w.level = level;
        }
      }
    }
    return out;
  }
}

