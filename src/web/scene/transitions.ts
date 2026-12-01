import type { VillageViewModel } from "@core/view";

/**
 * Pure: paths of Citizens that went from Sick to healthy between two Cursed views.
 * Returns nothing when either view is not the Cursed view, so the Cozy view never heals.
 * Citizens missing from either view (new or deleted files) are not heals.
 */
export function detectHeals(prev: VillageViewModel | null, curr: VillageViewModel | null): string[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed") return [];
  const wasSick = new Set(prev.citizens.filter((c) => c.face === "sick").map((c) => c.path));
  if (wasSick.size === 0) return [];
  return curr.citizens.filter((c) => c.face !== "sick" && wasSick.has(c.path)).map((c) => c.path);
}

/** Heal animation length in seconds; the reduced-motion colour fade is slower and smoother. */
export const HEAL_SECONDS = 1.8;
export const HEAL_SECONDS_REDUCED = 2.4;

/** Pure: eased 0..1..0 envelope for the heal glow at `age` seconds (no flicker, one smooth bump). */
export function healEnvelope(age: number, duration: number): number {
  if (age <= 0 || age >= duration) return 0;
  const t = age / duration;
  return Math.sin(Math.PI * t) ** 2;
}

// ---- Freed settling ------------------------------------------------------------------------

/**
 * Pure: ids of Districts that became Freed (lanterns lit) between two Cursed views. Nothing on the
 * first view (no previous view), on a Cozy/Cursed Preview switch or the JINX swap (one of the two
 * views is Cozy), and nothing for Districts that are new in `curr`.
 */
export function detectFreedDistricts(prev: VillageViewModel | null, curr: VillageViewModel | null): string[] {
  if (!prev || !curr || prev.mode !== "cursed" || curr.mode !== "cursed") return [];
  const before = new Map(prev.districts.map((d) => [d.id, d.lanterns]));
  return curr.districts.filter((d) => d.lanterns && before.get(d.id) === false).map((d) => d.id);
}

/** Length of one piece's settle, its start height above its place and its starting scale. */
export const SETTLE_MS = 600;
export const SETTLE_DROP = 0.1;
export const SETTLE_SCALE_FROM = 0.96;
/** Largest per-piece start delay, so a district's pieces settle one after another. */
export const SETTLE_STAGGER_MS = 200;
/** Every piece of a district is in place this long after the district was freed. */
export const SETTLE_TOTAL_MS = SETTLE_STAGGER_MS + SETTLE_MS;
/** Ease-out-back overshoot constant: about 3.7 % past the target, then back. */
export const SETTLE_BACK = 1;

/** Ease-out-back on [0, 1]: 0 at 0, exactly 1 at 1, a small overshoot just before the end. */
export function easeOutBack(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const x = p - 1;
  return 1 + (SETTLE_BACK + 1) * x * x * x + SETTLE_BACK * x * x;
}

/** Deterministic start delay in [0, SETTLE_STAGGER_MS) for a piece seed. */
export function settleDelay(seed: number): number {
  let h = Math.imul((seed | 0) ^ 0x5e771e, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h / 4294967296) * SETTLE_STAGGER_MS;
}

export interface SettlePose {
  /** Height above the resting place (slightly below 0 during the overshoot). */
  dy: number;
  /** Uniform scale factor. */
  scale: number;
}
export const newSettlePose = (): SettlePose => ({ dy: 0, scale: 1 });

/**
 * A piece `elapsedMs` after its district was freed, with its own `delayMs`: raised by SETTLE_DROP and
 * a little small until the delay passes, then drops into place with an ease-out-back. Exactly
 * { dy: 0, scale: 1 } once the settle is over. Writes into `out`.
 */
export function settleOffset(elapsedMs: number, delayMs: number, out: SettlePose = newSettlePose()): SettlePose {
  const p = (elapsedMs - delayMs) / SETTLE_MS;
  if (p >= 1 || !Number.isFinite(p)) {
    out.dy = 0;
    out.scale = 1;
    return out;
  }
  const e = easeOutBack(p);
  out.dy = SETTLE_DROP * (1 - e);
  out.scale = SETTLE_SCALE_FROM + (1 - SETTLE_SCALE_FROM) * e;
  return out;
}

/** Stable seed for a fence piece from its tile and edge. */
export const edgeSeed = (q: number, r: number, edge: number): number => (Math.imul(q | 0, 73856093) ^ Math.imul(r | 0, 19349663) ^ Math.imul(edge | 0, 83492791)) | 0;
