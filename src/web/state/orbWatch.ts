// Shared "where is the Chronicler orb and who is it staring at" store (task 23.23), written by the orb (task 23.24)
// and read by Villagers in useFrame. Presentation only, never WorldState. Allocation-free: plain numbers and one
// string; `version` goes up on every change so readers can cheaply see that something changed.
//
// Times are in the R3F clock's ms (`clock.elapsedTime * 1000`), the same clock Villagers uses.
//
// Writer API (task 23.24):
//   setOrbPosition(x, y, z)                    every frame the orb moves (world units)
//   startStare(path, startMs, durationMs?)     the orb stares at the Citizen of that file path
//   endStare()                                 the stare is over (also ends by itself at startMs + durationMs)
//   resetOrbWatch()                            back to the perch, no stare
// Reader API (Villagers): getOrbWatch() returns the one shared object (read its fields; never write them directly),
//   stareActive(nowMs) is true while a stare is running.
import { CASTLE_TILE } from "@core/layout";
import { tileToWorld } from "../scene/tiles";
import { CASTLE_HEIGHT_FALLBACK, orbHeightFor } from "../scene/sceneMath";

export interface OrbWatch {
  /** The orb's world position. It starts at its perch above the castle. */
  x: number;
  y: number;
  z: number;
  /** File path of the stared-at Citizen, or "" for no stare. */
  starePath: string;
  /** Start of the stare and how long it lasts (ms, R3F clock). */
  stareStartMs: number;
  stareDurationMs: number;
  /** What the orb is doing (orbDirector's ACT_*) and the point its eyes and beam are on (the subject of the act, or ahead along its path). Task 23.27: Director_Mode follows it. */
  act: number;
  tx: number;
  ty: number;
  tz: number;
  /** Goes up on every write. */
  version: number;
}

/** Default stare length when the writer gives none (the orb stares for 2-3 s). */
export const DEFAULT_STARE_MS = 2500;

const perch = (() => {
  const [x, z] = tileToWorld(CASTLE_TILE);
  return { x, y: orbHeightFor(CASTLE_HEIGHT_FALLBACK), z };
})();
/** The orb's perch above the castle (the default position). */
export const ORB_PERCH: Readonly<{ x: number; y: number; z: number }> = perch;

const watch: OrbWatch = { x: perch.x, y: perch.y, z: perch.z, starePath: "", stareStartMs: 0, stareDurationMs: 0, act: 0, tx: perch.x, ty: 0, tz: perch.z, version: 0 };

export const getOrbWatch = (): Readonly<OrbWatch> => watch;

export function setOrbPosition(x: number, y: number, z: number): void {
  watch.x = x;
  watch.y = y;
  watch.z = z;
  watch.version++;
}
/** The orb's act and what it is looking at (every frame, with the position). */
export function setOrbSubject(act: number, tx: number, ty: number, tz: number): void {
  watch.act = act;
  watch.tx = tx;
  watch.ty = ty;
  watch.tz = tz;
}
export function startStare(path: string, startMs: number, durationMs: number = DEFAULT_STARE_MS): void {
  watch.starePath = path;
  watch.stareStartMs = startMs;
  watch.stareDurationMs = durationMs;
  watch.version++;
}
export function endStare(): void {
  watch.starePath = "";
  watch.stareDurationMs = 0;
  watch.version++;
}
/** True while a stare is running at `nowMs`. */
export const stareActive = (nowMs: number): boolean => watch.starePath !== "" && nowMs >= watch.stareStartMs && nowMs < watch.stareStartMs + watch.stareDurationMs;
/** Back to the perch with no stare (also the test helper). */
export function resetOrbWatch(): void {
  watch.x = perch.x;
  watch.y = perch.y;
  watch.z = perch.z;
  watch.act = 0;
  watch.tx = perch.x;
  watch.ty = 0;
  watch.tz = perch.z;
  endStare();
}
