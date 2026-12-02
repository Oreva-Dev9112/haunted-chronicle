// Director_Mode shot list, timing and camera poses (req 17.2, 17.6). Pure: no three, no clock.
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { tileToWorld } from "./tiles";
import { MIN_CAMERA_DISTANCE } from "./camera";

export type Vec3 = [number, number, number];
export interface Pose {
  position: Vec3;
  target: Vec3;
}

/**
 * The planned shots, in playing order (req 17.2). Task 23.27 adds "orb" after "sick": a follow shot behind the Chronicler orb while
 * it stares at or zaps a Citizen. It plays only in the Cursed view that is not finished (the orb is not drawn in the Cozy view
 * and is parked when finished), so there `directorShots` leaves it out.
 */
export const SHOT_ORDER = ["wide", "castle", "sick", "orb", "freed", "finale"] as const;
export type ShotKind = (typeof SHOT_ORDER)[number];

/** Length of each shot, including its opening glide. */
export const SHOT_MS: Readonly<Record<ShotKind, number>> = { wide: 4500, castle: 4000, sick: 4500, orb: 6000, freed: 4000, finale: 5000 };
/** Opening glide from the previous framing; the rest of the shot is a slow orbit drift. */
export const MOVE_MS = 1800;
/** Orbit drift over the hold part of each shot, in radians around the shot target. */
const DRIFT_RAD: Readonly<Record<ShotKind, number>> = { wide: 0.35, castle: 0.3, sick: 0.25, orb: 0, freed: 0.25, finale: 0.5 };

export interface Shot {
  kind: ShotKind;
  /** Framing at the end of the glide (start of the drift). */
  pose: Pose;
  durationMs: number;
  driftRad: number;
  /** True when the view had nothing to show for this shot and a fallback target was used. */
  fallback: boolean;
  /** The pose follows something that moves (the orb): `directorFrame` takes it as `live`, and `pose` is only the framing used until there is one. */
  live?: boolean;
}

/** Camera on an orbit around `target`: azimuth from +z, elevation above the ground plane. */
export function orbitPose(target: Vec3, distanceIn: number, azimuth: number, elevation: number): Pose {
  // Same near limit as the orbit controls: never closer than the castle's clearance.
  const distance = Math.max(distanceIn, MIN_CAMERA_DISTANCE);
  const h = Math.cos(elevation) * distance;
  return {
    target: [...target],
    position: [target[0] + h * Math.sin(azimuth), target[1] + Math.sin(elevation) * distance, target[2] + h * Math.cos(azimuth)],
  };
}

interface Group {
  center: Vec3;
  /** Farthest tile from the centre, in world units. */
  spread: number;
}

function groupOf(tiles: readonly Tile[]): Group | null {
  if (tiles.length === 0) return null;
  const pts = tiles.map(tileToWorld);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const spread = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz)));
  return { center: [cx, 0, cz], spread };
}

/** Districts with citizens, largest first, ties by id (deterministic). */
function districtsBySize(view: VillageViewModel) {
  return view.districts.filter((d) => d.citizenPaths.length > 0).sort((a, b) => b.citizenPaths.length - a.citizenPaths.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function districtTiles(view: VillageViewModel, id: string): Tile[] {
  return view.citizens.filter((c) => c.districtId === id).map((c) => c.tile);
}

const closeDistance = (g: Group, fitDistance: number) => Math.min(Math.max(10, g.spread * 2.4 + 9), Math.max(10, fitDistance * 0.6));

/**
 * The five planned shots for a view model. Targets come from the view only:
 * - sick: houses whose citizen is sick in this view; with none (always so in the Cozy_View),
 *   the largest district.
 * - freed: the largest Freed District (lanterns) in this view; with none, the largest district
 *   not used by the sick shot, else the largest district, else the castle.
 * `fitDistance` is the god-view camera distance that fits the whole island.
 */
export function directorShots(view: VillageViewModel, fitDistance: number): Shot[] {
  const castle: Vec3 = [0, 0, 0];
  const bySize = districtsBySize(view);
  const fallbackGroup = (skip?: string): Group | null => {
    const d = bySize.find((x) => x.id !== skip) ?? bySize[0];
    return d ? groupOf(districtTiles(view, d.id)) : null;
  };

  const sickTiles = view.citizens.filter((c) => c.face === "sick").map((c) => c.tile);
  const sickGroup = groupOf(sickTiles);
  const sick = sickGroup ?? fallbackGroup() ?? { center: castle, spread: 0 };

  const freedDistrict = bySize.find((d) => d.lanterns);
  const freedGroup = freedDistrict ? groupOf(districtTiles(view, freedDistrict.id)) : null;
  const freed = freedGroup ?? fallbackGroup(sickGroup ? undefined : bySize[0]?.id) ?? { center: castle, spread: 0 };

  const shot = (kind: ShotKind, pose: Pose, fallback = false, live = false): Shot => ({ kind, pose, durationMs: SHOT_MS[kind], driftRad: DRIFT_RAD[kind], fallback, ...(live ? { live } : {}) });
  const shots = [
    shot("wide", orbitPose(castle, fitDistance, -0.35, 0.84)),
    shot("castle", orbitPose([0, 1.5, 0], Math.max(12, fitDistance * 0.35), 0.4, 0.42)),
    shot("sick", orbitPose(sick.center, closeDistance(sick, fitDistance), -0.5, 0.62), sickGroup === null),
  ];
  // The orb is drawn and at work only in the Cursed view that is not finished. Cozy: the shot is skipped (nothing to follow, and a
  // stand-in close-up would only repeat the "sick" and "freed" ones); the other five shots play as before.
  if (view.chronicler === true && view.finished !== true) shots.push(shot("orb", orbitPose([0, 3, 0], Math.max(12, fitDistance * 0.3), -0.4, 0.4), false, true));
  shots.push(
    shot("freed", orbitPose(freed.center, closeDistance(freed, fitDistance), 0.6, 0.7), freedGroup === null),
    shot("finale", orbitPose(castle, fitDistance * 1.15, 0.9, 1.0)),
  );
  return shots;
}

export const directorTotalMs = (shots: readonly Shot[]): number => shots.reduce((s, x) => s + x.durationMs, 0);

/** Rotate a pose around its target about the vertical axis. */
export function drift(pose: Pose, angle: number): Pose {
  const [tx, ty, tz] = pose.target;
  const dx = pose.position[0] - tx;
  const dz = pose.position[2] - tz;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { target: [...pose.target], position: [tx + dx * c + dz * s, pose.position[1], tz - dx * s + dz * c] };
}

const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

// ---- The orb shot -------------------------------------------------------------------------------------------------

/** The camera sits this far above the horizontal through the orb (radians of elevation). */
export const ORB_FOLLOW_ELEVATION = 0.4;
/** Closest follow distance, and the extra share and gap over the orb's camera keep-out radius (camera.orbKeepOutRadius), so the follow distance is never inside it. */
export const ORB_FOLLOW_MIN = 4.2;
export const ORB_FOLLOW_KEEPOUT_SHARE = 1.12;
export const ORB_FOLLOW_KEEPOUT_GAP = 0.3;
/** Time constant (ms) of the turn of the follow heading. */
export const ORB_HEADING_TAU_MS = 350;
/** The heading follows the target only when the orb is at least this far from it sideways; above the target it keeps the old heading. */
export const ORB_HEADING_MIN_GAP = 0.8;

/** Distance from the orb to the camera: at least the keep-out radius of the orb (with a margin), at least ORB_FOLLOW_MIN. */
export const orbFollowDistance = (keepOutRadius: number): number => Math.max(ORB_FOLLOW_MIN, keepOutRadius * ORB_FOLLOW_KEEPOUT_SHARE + ORB_FOLLOW_KEEPOUT_GAP);

/** Horizontal unit direction the camera looks along behind the orb (from the orb toward its target). Kept between frames. */
export interface FollowHeading {
  x: number;
  z: number;
}
export const newFollowHeading = (x = 0, z = -1): FollowHeading => ({ x, z });

/**
 * Turns the heading toward the horizontal direction orb -> target over about ORB_HEADING_TAU_MS. While the orb is right above its
 * target (the stare) the direction is undefined and the heading stays. In place; allocation-free.
 */
export function stepFollowHeading(h: FollowHeading, orb: Readonly<Vec3>, target: Readonly<Vec3>, dtMs: number): FollowHeading {
  const dx = target[0] - orb[0];
  const dz = target[2] - orb[2];
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len < ORB_HEADING_MIN_GAP) return h;
  const k = 1 - Math.exp(-Math.max(dtMs, 0) / ORB_HEADING_TAU_MS);
  let nx = h.x + (dx / len - h.x) * k;
  let nz = h.z + (dz / len - h.z) * k;
  let n = Math.sqrt(nx * nx + nz * nz);
  if (n < 1e-6) {
    nx = dx / len;
    nz = dz / len;
    n = 1;
  }
  h.x = nx / n;
  h.z = nz / n;
  return h;
}

/**
 * The camera of the orb shot: behind the orb (opposite its heading toward the target) and a little above it, at
 * `orbFollowDistance(keepOutRadius)` from it, looking at the target, so the orb is in the frame between the camera and the
 * Citizen it stares at or zaps. Writes into `out`.
 */
export function orbFollowPose(orb: Readonly<Vec3>, target: Readonly<Vec3>, heading: Readonly<FollowHeading>, keepOutRadius: number, out: Pose): Pose {
  const d = orbFollowDistance(keepOutRadius);
  const back = d * Math.cos(ORB_FOLLOW_ELEVATION);
  out.position[0] = orb[0] - heading.x * back;
  out.position[1] = orb[1] + d * Math.sin(ORB_FOLLOW_ELEVATION);
  out.position[2] = orb[2] - heading.z * back;
  out.target[0] = target[0];
  out.target[1] = target[1];
  out.target[2] = target[2];
  return out;
}

export interface DirectorFrame {
  /** Index of the shot playing, or shots.length once done. */
  index: number;
  pose: Pose;
  done: boolean;
}

/**
 * Camera pose `elapsedMs` after Director_Mode started from camera `start`.
 * With motion: each shot glides from the previous framing for MOVE_MS, then drifts slowly.
 * Reduced_Motion: a cut to each shot, held still (req 17.6).
 */
export function directorFrame(shots: readonly Shot[], start: Pose, elapsedMs: number, reducedMotion: boolean, live: Pose | null = null): DirectorFrame {
  // A live shot (the orb) takes the pose the caller computed for this frame (`live`), else its own fixed framing. It does not drift.
  const poseOf = (s: Shot): Pose => (s.live && live ? live : s.pose);
  const endOf = (s: Shot): Pose => (reducedMotion || s.live ? poseOf(s) : drift(s.pose, s.driftRad));
  let t0 = 0;
  let prev = start;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i]!;
    const t = elapsedMs - t0;
    if (t < s.durationMs) {
      const pose = poseOf(s);
      if (reducedMotion) return { index: i, pose: { position: [...pose.position], target: [...pose.target] }, done: false };
      if (t < MOVE_MS) {
        const k = ease(t / MOVE_MS);
        return { index: i, pose: { position: lerp3(prev.position, pose.position, k), target: lerp3(prev.target, pose.target, k) }, done: false };
      }
      if (s.live) return { index: i, pose: { position: [...pose.position], target: [...pose.target] }, done: false };
      const hold = Math.max(1, s.durationMs - MOVE_MS);
      return { index: i, pose: drift(s.pose, s.driftRad * ((t - MOVE_MS) / hold)), done: false };
    }
    t0 += s.durationMs;
    prev = endOf(s);
  }
  return { index: shots.length, pose: prev, done: true };
}

/** True when a key event's target is a text field, select or editable element (single keys must not act there). */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  const tag = el?.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || el?.isContentEditable === true;
}

/** True when a keydown should start Director_Mode: plain D, not typed into a form field (req 17.1). */
export function isDirectorStartKey(e: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "target">): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return false;
  if (e.key !== "d" && e.key !== "D") return false;
  return !isTypingTarget(e.target);
}
