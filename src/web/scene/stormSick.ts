// The lightning for newly sick houses, retimed to follow the orb (task 23.24). A newly sick house waits in the orb's
// sick queue; the orb flies there and zaps it, and the strike is requested so its flash lands as the zap ends. If the orb
// has not got to it by SICK_DEADLINE_MS (it is busy with another zap, or not shown), the strike goes ahead anyway, so
// a strike is never more than about 2.5 s behind the sickness. Everything still goes through the director's flash cap.
import { dueSick, queueRemove, type OrbCommands } from "../state/orbCommands";
import { SICK_DEADLINE_MS } from "./orbDirector";
import type { Strike, StormDirector } from "./strikes";

/**
 * Requests the strikes that are due at `frameMs` (R3F clock) for the sick queue entries, at storm time `stormMs`, and
 * writes the accepted ones into `landed` from index 0. Returns how many. Allocation-free.
 */
export function landDueSick(cmds: OrbCommands, frameMs: number, stormMs: number, houses: ReadonlyMap<string, readonly [number, number]>, director: StormDirector, landed: Strike[]): number {
  let n = 0;
  for (let due = dueSick(cmds, frameMs, SICK_DEADLINE_MS); due >= 0; due = dueSick(cmds, frameMs, SICK_DEADLINE_MS)) {
    const path = cmds.sick.path[due]!;
    queueRemove(cmds.sick, due);
    const at = houses.get(path);
    if (!at) continue;
    const strike = director.requestSick(stormMs, path, at[0], at[1]);
    if (strike && n < landed.length) landed[n++] = strike;
  }
  return n;
}
