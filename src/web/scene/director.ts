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

/** The planned shots, in playing order (req 17.2). */
export const SHOT_ORDER = ["wide", "castle", "sick", "freed", "finale"] as const;
export type ShotKind = (typeof SHOT_ORDER)[number];

/** Length of each shot, including its opening glide. */
export const SHOT_MS: Readonly<Record<ShotKind, number>> = { wide: 4500, castle: 4000, sick: 4500, freed: 4000, finale: 5000 };
/** Opening glide from the previous framing; the rest of the shot is a slow orbit drift. */
export const MOVE_MS = 1800;
/** Orbit drift over the hold part of each shot, in radians around the shot target. */
const DRIFT_RAD: Readonly<Record<ShotKind, number>> = { wide: 0.35, castle: 0.3, sick: 0.25, freed: 0.25, finale: 0.5 };

export interface Shot {
  kind: ShotKind;
  /** Framing at the end of the glide (start of the drift). */
  pose: Pose;
  durationMs: number;
  driftRad: number;
  /** True when the view had nothing to show for this shot and a fallback target was used. */
  fallback: boolean;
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

  const shot = (kind: ShotKind, pose: Pose, fallback = false): Shot => ({ kind, pose, durationMs: SHOT_MS[kind], driftRad: DRIFT_RAD[kind], fallback });
  return [
    shot("wide", orbitPose(castle, fitDistance, -0.35, 0.84)),
    shot("castle", orbitPose([0, 1.5, 0], Math.max(12, fitDistance * 0.35), 0.4, 0.42)),
    shot("sick", orbitPose(sick.center, closeDistance(sick, fitDistance), -0.5, 0.62), sickGroup === null),
    shot("freed", orbitPose(freed.center, closeDistance(freed, fitDistance), 0.6, 0.7), freedGroup === null),
    shot("finale", orbitPose(castle, fitDistance * 1.15, 0.9, 1.0)),
  ];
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
export function directorFrame(shots: readonly Shot[], start: Pose, elapsedMs: number, reducedMotion: boolean): DirectorFrame {
  const endOf = (s: Shot): Pose => (reducedMotion ? s.pose : drift(s.pose, s.driftRad));
  let t0 = 0;
  let prev = start;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i]!;
    const t = elapsedMs - t0;
    if (t < s.durationMs) {
      if (reducedMotion) return { index: i, pose: { position: [...s.pose.position], target: [...s.pose.target] }, done: false };
      if (t < MOVE_MS) {
        const k = ease(t / MOVE_MS);
        return { index: i, pose: { position: lerp3(prev.position, s.pose.position, k), target: lerp3(prev.target, s.pose.target, k) }, done: false };
      }
      const hold = Math.max(1, s.durationMs - MOVE_MS);
      return { index: i, pose: drift(s.pose, s.driftRad * ((t - MOVE_MS) / hold)), done: false };
    }
    t0 += s.durationMs;
    prev = endOf(s);
  }
  return { index: shots.length, pose: prev, done: true };
}

/** True when a keydown should start Director_Mode: plain D, not typed into a form field (req 17.1). */
export function isDirectorStartKey(e: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "target">): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return false;
  if (e.key !== "d" && e.key !== "D") return false;
  const el = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  const tag = el?.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || el?.isContentEditable) return false;
  return true;
}
