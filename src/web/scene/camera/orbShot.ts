// The per-frame side of Director_Mode's orb shot (task 23.27): reads where the orb is and what it looks at (state/orbWatch.ts),
// asks it to start a stare when it is idle, and gives `directorFrame` the live follow pose. The maths is in director.ts
// (`stepFollowHeading`, `orbFollowPose`). No three or React; allocation-free per frame (one rig, reused).
import { orbCommands } from "../../state/orbCommands";
import { getOrbWatch, stareActive } from "../../state/orbWatch";
import { ACT_STARE, ACT_ZAP } from "../orbDirector";
import { MOVE_MS, newFollowHeading, orbFollowPose, stepFollowHeading, type FollowHeading, type Pose, type Shot, type Vec3 } from "../director";

/** The stare is asked for this long before the orb shot starts, so the orb is already on its way when the camera arrives. */
export const ORB_SHOT_LEAD_MS = 600;
/** Reduced motion: the camera cuts to the orb once it stares, or this long after the shot started at the latest, and then holds still. */
export const ORB_SHOT_CUT_MS = 1500;

export interface OrbShotRig {
  heading: FollowHeading;
  live: Pose;
  frozen: Pose;
  hasFrozen: boolean;
  requested: boolean;
  orb: Vec3;
  target: Vec3;
}
export const newOrbShotRig = (): OrbShotRig => ({
  heading: newFollowHeading(),
  live: { position: [0, 0, 0], target: [0, 0, 0] },
  frozen: { position: [0, 0, 0], target: [0, 0, 0] },
  hasFrozen: false,
  requested: false,
  orb: [0, 0, 0],
  target: [0, 0, 0],
});
/** A new run of Director_Mode: forget the last one. The camera at (cx, cz) decides which side the first look is from. */
export function resetOrbShot(rig: OrbShotRig, cx: number, cz: number): void {
  const w = getOrbWatch();
  const dx = w.x - cx;
  const dz = w.z - cz;
  const len = Math.hypot(dx, dz);
  rig.heading.x = len > 1e-6 ? dx / len : 0;
  rig.heading.z = len > 1e-6 ? dz / len : -1;
  rig.hasFrozen = false;
  rig.requested = false;
}

/** When (ms after Director_Mode started) the orb shot starts, or null when the list has none. */
export function orbShotStartMs(shots: readonly Shot[]): number | null {
  let t = 0;
  for (let i = 0; i < shots.length; i++) {
    if (shots[i]!.kind === "orb") return t;
    t += shots[i]!.durationMs;
  }
  return null;
}

/**
 * The live pose of the orb shot for this frame (a reused object), or null before there is one to show (then the shot's own
 * framing is used). `keepOutRadius` is the orb's camera keep-out radius. `sceneMs` is the R3F clock the orb's stares run on.
 */
export function orbShotPose(rig: OrbShotRig, startMs: number | null, elapsedMs: number, dtMs: number, reduced: boolean, sceneMs: number, keepOutRadius: number): Pose | null {
  if (startMs === null) return null;
  const w = getOrbWatch();
  rig.orb[0] = w.x;
  rig.orb[1] = w.y;
  rig.orb[2] = w.z;
  rig.target[0] = w.tx;
  rig.target[1] = w.ty;
  rig.target[2] = w.tz;
  stepFollowHeading(rig.heading, rig.orb, rig.target, dtMs);
  // The shot always shows the orb at work: if it is not staring or zapping, ask it for a stare on a visible Citizen.
  if (!rig.requested && elapsedMs >= startMs - ORB_SHOT_LEAD_MS) {
    rig.requested = true;
    if (w.act !== ACT_STARE && w.act !== ACT_ZAP) orbCommands.stareNow = true;
  }
  if (elapsedMs < startMs - MOVE_MS) return null;
  orbFollowPose(rig.orb, rig.target, rig.heading, keepOutRadius, rig.live);
  if (!reduced) return rig.live;
  // Reduced motion: a cut to the orb at work, then still.
  if (!rig.hasFrozen) {
    if (elapsedMs < startMs || !(stareActive(sceneMs) || elapsedMs - startMs >= ORB_SHOT_CUT_MS)) return null;
    for (let i = 0; i < 3; i++) {
      rig.frozen.position[i] = rig.live.position[i]!;
      rig.frozen.target[i] = rig.live.target[i]!;
    }
    rig.hasFrozen = true;
  }
  return rig.frozen;
}
