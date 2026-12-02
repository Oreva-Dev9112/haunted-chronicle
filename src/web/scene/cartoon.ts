// Pure rules for the cartoon citizens (task 23.23): which face each Citizen shows, the ink outline's width and colour,
// the flinch at a lightning strike, the stare freeze and tremble, the glance up at the orb, and the sick rim pulse.
// No three, React, DOM or clock: every time is passed in, and everything that runs per frame writes into `out`.
import type { CitizenView, DistrictView, Expression, ViewMode } from "@core/view";
import type { Crowd } from "./walking";

/**
 * The atlas cell a Citizen shows. Cozy: a gentle smile for everyone (concealment: it never depends on the real
 * state). Cursed: Sick citizens look sick, everyone else is scared, in any district. Once the user has declared the
 * project finished the dawn comes and the village smiles again. `district` is accepted for the call shape; the rule
 * does not need it (the movement mood still follows the district). Web layer only: src/core/view.ts is unchanged.
 */
export function citizenExpression(mode: ViewMode, citizen: Pick<CitizenView, "face" | "expression">, _district?: Pick<DistrictView, "dark" | "redGlow"> | undefined, finished = false): Expression {
  if (mode === "cozy" || finished) return "happy";
  return citizen.face === "sick" || citizen.expression === "sick" ? "sick" : "scared";
}

// ---- Ink outline ---------------------------------------------------------------------------------------------

/** Near-black ink of the outline and of the eyes and mouth. Unlit, unfogged and not tone mapped, so it is the same at night. */
export const INK_COLOR = "#14101a";
/** Linear luminance of INK_COLOR (r 0.0070, g 0.0052, b 0.0103). */
export const INK_OUT_LUMA = 0.2126 * 0.007 + 0.7152 * 0.0052 + 0.0722 * 0.0103;
/**
 * Screen width of the outline in CSS pixels, and the range it may ever take. Task 23.27: a bold cartoon ink line, about 4.5 px
 * on a 1080 px tall window at the default camera (it was 2.5 px, range 1.5 to 3.5). The line is as dark as INK_COLOR and fully
 * opaque (no fog, no tone mapping, no transparency), see OUTLINE_MATERIAL_PARAMS in Citizen.tsx.
 */
export const OUTLINE_PX = 4.5;
export const OUTLINE_MIN_PX = 3;
export const OUTLINE_MAX_PX = 6;
/** The push never exceeds this share of the body's own radius, so a tiny (hidden or far) body gets no dot. Was 0.35: the bolder line needs room. */
export const OUTLINE_MAX_SHARE = 0.8;

export const clampOutlinePx = (px: number): number => (Number.isFinite(px) ? Math.min(OUTLINE_MAX_PX, Math.max(OUTLINE_MIN_PX, px)) : OUTLINE_PX);

/**
 * World width that shows `px` CSS pixels at `distance` (along the view axis) for a perspective camera with vertical
 * field of view `fovDeg` and a viewport `viewportHeightPx` tall. The vertex shader computes the same value.
 */
export function outlineWorldWidth(distance: number, fovDeg: number, viewportHeightPx: number, px: number = OUTLINE_PX): number {
  const d = Math.max(distance, 0);
  const h = Math.max(viewportHeightPx, 1);
  return (clampOutlinePx(px) * 2 * d * Math.tan((fovDeg * Math.PI) / 360)) / h;
}
/** The pixels a world width covers (the inverse of outlineWorldWidth). */
export function outlineScreenPx(worldWidth: number, distance: number, fovDeg: number, viewportHeightPx: number): number {
  const span = 2 * Math.max(distance, 1e-9) * Math.tan((fovDeg * Math.PI) / 360);
  return (worldWidth * Math.max(viewportHeightPx, 1)) / span;
}
/** The pushed width the shader uses: the pixel width, held to a share of the body radius. */
export const outlinePush = (worldWidth: number, bodyRadius: number): number => Math.min(worldWidth, OUTLINE_MAX_SHARE * Math.max(bodyRadius, 0));

/**
 * Luminance of an eye or mouth mark: always the ink's own, whatever the light or the night (faceShade's cap and the
 * scene lights do not touch it). The face shader writes this colour over the lit mark after fog.
 */
export const inkMarkLuma = (_lightLuma: number, _night: boolean): number => INK_OUT_LUMA;

// ---- Flinch at a strike --------------------------------------------------------------------------------------

export const FLINCH_MS = 250;
/** Hop height as a share of the body radius, and the shrink (scale lost) at the peak. */
export const FLINCH_HOP = 0.3;
export const FLINCH_SHRINK = 0.1;
/** Citizens do not all jump on the same frame: up to this many ms after the strike. */
export const FLINCH_STAGGER_MS = 72;

export interface Flinch {
  /** 0..1, the hop height share (times FLINCH_HOP of the body radius). */
  hop: number;
  /** 0..FLINCH_SHRINK scale lost. */
  shrink: number;
}
export const newFlinch = (): Flinch => ({ hop: 0, shrink: 0 });
/** Flinch of a citizen `ageMs` after the strike. Starts at 0 at the strike, peaks mid-way, back to 0 at FLINCH_MS. Reduced motion: none. */
export function flinchAt(ageMs: number, reduced: boolean, out: Flinch): Flinch {
  if (reduced || !(ageMs > 0) || ageMs >= FLINCH_MS) {
    out.hop = 0;
    out.shrink = 0;
    return out;
  }
  const e = Math.sin((Math.PI * ageMs) / FLINCH_MS);
  out.hop = e;
  out.shrink = FLINCH_SHRINK * e;
  return out;
}
/** Per-citizen delay (ms, 0..FLINCH_STAGGER_MS) after the strike. */
export const flinchStaggerMs = (index: number): number => ((index * 7919) % 13) * (FLINCH_STAGGER_MS / 12);
/** Age (ms) of the most recent strike that has already flashed, or Infinity when none has. Allocation-free. */
export function latestStrikeAge(strikes: readonly { readonly flashAt: readonly number[] }[], nowMs: number): number {
  let best = Infinity;
  for (let i = 0; i < strikes.length; i++) {
    const at = strikes[i]!.flashAt[0];
    if (at === undefined) continue;
    const age = nowMs - at;
    if (age >= 0 && age < best) best = age;
  }
  return best;
}

// ---- Stare: freeze and tremble -------------------------------------------------------------------------------

/** The stared-at Citizen trembles by at most this share of its body radius. */
export const TREMBLE_SHARE = 0.12;
const TREMBLE_HZ = 22;
export interface Tremble {
  x: number;
  z: number;
}
/** Small fast jitter of a trembling citizen (different per index). Reduced motion: none. */
export function trembleAt(tMs: number, index: number, bodyRadius: number, reduced: boolean, out: Tremble): Tremble {
  if (reduced) {
    out.x = 0;
    out.z = 0;
    return out;
  }
  const w = (tMs / 1000) * TREMBLE_HZ * Math.PI * 2;
  out.x = Math.sin(w + index * 1.7) * TREMBLE_SHARE * bodyRadius;
  out.z = Math.cos(w * 1.3 + index * 0.9) * TREMBLE_SHARE * bodyRadius;
  return out;
}

/** The held state of the stared-at citizen's crowd entry (its clock, spot and heading while the stare lasts). */
export interface StareHold {
  index: number;
  clock: number;
  x: number;
  z: number;
  heading: number;
  rate: number;
}
export const newStareHold = (): StareHold => ({ index: -1, clock: 0, x: 0, z: 0, heading: 0, rate: 0 });
type HoldCrowd = Pick<Crowd, "clock" | "x" | "z" | "heading" | "rate">;
/** Before the crowd step: remember the target's entry when the stare starts (target -1: none, release). */
export function holdBegin(h: StareHold, c: HoldCrowd, target: number): void {
  if (target < 0) {
    h.index = -1;
    return;
  }
  if (h.index === target) return;
  h.index = target;
  h.clock = c.clock[target]!;
  h.x = c.x[target]!;
  h.z = c.z[target]!;
  h.heading = c.heading[target]!;
  h.rate = c.rate[target]!;
}
/** After the crowd step: put the held entry back, so the citizen did not move or advance its clock. */
export function holdEnd(h: StareHold, c: HoldCrowd): void {
  const i = h.index;
  if (i < 0) return;
  c.clock[i] = h.clock;
  c.x[i] = h.x;
  c.z[i] = h.z;
  c.heading[i] = h.heading;
  c.rate[i] = 0;
}

// ---- Glance up at the orb -----------------------------------------------------------------------------------

/** Citizens this close (world units, on the ground) to the orb's ground point glance up. */
export const GLANCE_RADIUS = 3;
/** 0..1 how far a citizen at ground offset (dx, dz) from the orb looks up: 1 right under it, 0 at GLANCE_RADIUS and beyond. */
export function glanceUpWeight(dx: number, dz: number, radius: number = GLANCE_RADIUS): number {
  const d = Math.sqrt(dx * dx + dz * dz);
  if (!(d < radius)) return 0;
  const t = 1 - d / radius;
  return t * t * (3 - 2 * t);
}
/** Share of the face patch the eyes shift up by at full glance (patch units, -0.5..0.5). */
export const LOOK_UP_SHIFT = 0.05;

// ---- Sick rim ----------------------------------------------------------------------------------------------

export const RIM_PERIOD_MS = 1500;
/** Strength of the faint red rim of sick bodies: 0.35..1 pulse over RIM_PERIOD_MS; fixed (0.65) under reduced motion. */
export function rimPulse(tMs: number, reduced: boolean): number {
  if (reduced) return 0.65;
  return 0.675 + 0.325 * Math.sin((tMs / RIM_PERIOD_MS) * Math.PI * 2);
}
