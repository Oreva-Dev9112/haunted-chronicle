/**
 * Cursed storm schedule. Pure and deterministic: every value comes from a seed and the time since
 * the storm started (the first moment the cursed view is shown, normally the JINX Reveal swap).
 *
 * Photosensitivity: each strike has at most 2 flashes inside 360 ms, and strikes are at least
 * 15 s apart, so no 1 s window can hold more than 3 flashes (in practice at most 2).
 */
export const STORM_SEED = 0x57a2e1;
/**
 * The first strike lands 3.2-3.5 s after the storm starts (task 23.27): at the end of the JINX fog roll (jinxIntro.ts,
 * JINX_FOG_ROLL_MS = 3 s), then the rain starts. It was 3-5 s.
 */
export const FIRST_STRIKE_MIN_MS = 3200;
export const FIRST_STRIKE_MAX_MS = 3500;
export const STRIKE_GAP_MIN_MS = 15000;
export const STRIKE_GAP_MAX_MS = 30000;
/** Two clear cold flashes: on 0-120 ms, off 120-240 ms, on 240-360 ms. */
export const FLASH_PULSES: readonly (readonly [number, number])[] = [[0, 120], [240, 360]];
/** Peak flash strength (0..1). Clearly visible; flashBoost keeps it short of a white-out. */
export const FLASH_MAX = 0.7;
/** The bolt is shown for BOLT_MS: full until BOLT_FADE_FROM_MS, then fading to 0. */
export const BOLT_MS = 500;
export const BOLT_FADE_FROM_MS = 300;
/** Exposure never rises above this factor during a flash, so no frame turns white. */
export const FLASH_EXPOSURE_MAX = 1.25;
/** Lighting boost for a flash strength: strike light intensity, extra hemisphere intensity, cold tint share and exposure factor. */
export function flashBoost(flash: number): { light: number; hemi: number; tint: number; exposure: number } {
  const f = Number.isFinite(flash) ? Math.min(Math.max(flash, 0), FLASH_MAX) : 0;
  return { light: f * 2.4, hemi: f * 1.1, tint: f * 0.8, exposure: Math.min(1 + f * 0.35, FLASH_EXPOSURE_MAX) };
}
export const THUNDER_DELAY_MS = 1000;

/** Murmur3-style finalizer: a stable 0..1 value per (seed, index, salt). */
export function stormRandom(seed: number, index: number, salt: number): number {
  let h = (seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Time (ms after storm start) of strike `index`. */
export function strikeTimeMs(seed: number, index: number): number {
  let t = FIRST_STRIKE_MIN_MS + stormRandom(seed, 0, 1) * (FIRST_STRIKE_MAX_MS - FIRST_STRIKE_MIN_MS);
  for (let i = 1; i <= index; i++) t += STRIKE_GAP_MIN_MS + stormRandom(seed, i, 1) * (STRIKE_GAP_MAX_MS - STRIKE_GAP_MIN_MS);
  return t;
}

/** Strike times up to and including `untilMs`. */
export function strikeTimesUntil(seed: number, untilMs: number): number[] {
  const out: number[] = [];
  for (let i = 0; ; i++) {
    const t = strikeTimeMs(seed, i);
    if (t > untilMs) return out;
    out.push(t);
  }
}

/** The latest strike at or before `elapsedMs`, or null before the first one. */
export function lastStrike(seed: number, elapsedMs: number): { index: number; atMs: number } | null {
  let last: { index: number; atMs: number } | null = null;
  for (let i = 0; ; i++) {
    const t = strikeTimeMs(seed, i);
    if (t > elapsedMs) return last;
    last = { index: i, atMs: t };
  }
}

/** The first strike strictly after `elapsedMs`. */
export function nextStrike(seed: number, elapsedMs: number): { index: number; atMs: number } {
  for (let i = 0; ; i++) {
    const t = strikeTimeMs(seed, i);
    if (t > elapsedMs) return { index: i, atMs: t };
  }
}

/** Flash strength `ageMs` after a strike: FLASH_MAX inside a pulse, else 0. */
export function flashAt(ageMs: number): number {
  for (const [on, off] of FLASH_PULSES) if (ageMs >= on && ageMs < off) return FLASH_MAX;
  return 0;
}

/** Bolt opacity `ageMs` after a strike: 1 until BOLT_FADE_FROM_MS, fading to 0 at BOLT_MS. */
export function boltOpacityAt(ageMs: number): number {
  if (ageMs < 0 || ageMs >= BOLT_MS) return 0;
  if (ageMs < BOLT_FADE_FROM_MS) return 1;
  return 1 - (ageMs - BOLT_FADE_FROM_MS) / (BOLT_MS - BOLT_FADE_FROM_MS);
}

export interface LightningFrame {
  /** 0..FLASH_MAX: boost for exposure, hemisphere light and the cold strike light. */
  flash: number;
  /** 0..1 bolt opacity. */
  bolt: number;
  /** Index of the strike being drawn, or -1. */
  strike: number;
}

const DARK: LightningFrame = { flash: 0, bolt: 0, strike: -1 };

/**
 * Visual lightning for one frame. `active` is the cursed, unfinished view; reduced motion shows no
 * flash and no bolt. `elapsedMs` is null until the storm has started.
 */
export function lightningFrame(seed: number, elapsedMs: number | null, active: boolean, reducedMotion: boolean): LightningFrame {
  if (!active || reducedMotion || elapsedMs === null || !Number.isFinite(elapsedMs) || elapsedMs < 0) return DARK;
  const last = lastStrike(seed, elapsedMs);
  if (!last) return DARK;
  const age = elapsedMs - last.atMs;
  const bolt = boltOpacityAt(age);
  const flash = flashAt(age);
  return bolt === 0 && flash === 0 ? DARK : { flash, bolt, strike: last.index };
}

/** Jagged bolt in unit space: x around 0 (about -0.35..0.35), y from 1 (cloud) down to 0. */
export function boltPath(seed: number, index: number): { trunk: [number, number][]; branch: [number, number][] } {
  const steps = 9;
  const trunk: [number, number][] = [];
  let x = (stormRandom(seed, index, 2) - 0.5) * 0.2;
  for (let i = 0; i <= steps; i++) {
    trunk.push([x, 1 - i / steps]);
    x += (stormRandom(seed, index, 10 + i) - 0.5) * 0.16;
    x = Math.max(-0.35, Math.min(0.35, x));
  }
  const from = 2 + Math.floor(stormRandom(seed, index, 3) * 3);
  const dir = stormRandom(seed, index, 4) < 0.5 ? -1 : 1;
  const branch: [number, number][] = [trunk[from]!];
  let [bx, by] = trunk[from]!;
  for (let i = 0; i < 3; i++) {
    bx += dir * (0.05 + stormRandom(seed, index, 30 + i) * 0.06);
    by -= 0.07 + stormRandom(seed, index, 40 + i) * 0.04;
    branch.push([bx, by]);
  }
  return { trunk, branch };
}

/** Per-strike thunder variation: lowpass cutoff (Hz), decay (s) and peak gain. */
export function thunderParams(seed: number, index: number): { cutoffHz: number; decaySec: number; gain: number } {
  return {
    cutoffHz: 150 + stormRandom(seed, index, 5) * 250,
    decaySec: 2 + stormRandom(seed, index, 6) * 2,
    gain: 0.6 + stormRandom(seed, index, 7) * 0.3,
  };
}

/** Largest number of flashes starting inside any `windowMs` window over the first `untilMs` (for tests). */
export function maxFlashesInWindow(seed: number, untilMs: number, windowMs = 1000): number {
  const starts = strikeTimesUntil(seed, untilMs).flatMap((t) => FLASH_PULSES.map(([on]) => t + on));
  let best = 0;
  for (let i = 0, j = 0; i < starts.length; i++) {
    while (starts[i]! - starts[j]! >= windowMs) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}
