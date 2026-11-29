// Finish gate (req 13.1, 13.2, 13.5). Pure: only the user's declaration sets `finished`.
// Clearing the flag when a problem appears lives in `deriveWorldState`.
import { stampEvents } from "./events";
import type { Snapshot, WorldState } from "./types";
import type { DeriveResult, EngineCtx } from "./world";

export type FinishBlocker = "tasks" | "sick" | "secrets" | "phase";

export interface FinishGate {
  /** True when the user may declare the project finished. */
  ok: boolean;
  /** Why the gate is closed, in a fixed order. Empty when `ok`. */
  blockers: FinishBlocker[];
}

/**
 * The gate passes only when every required task is ticked (optional tasks never count), no Citizen
 * is Sick, no secret finding exists, and the phase is `cursed`.
 */
export function finishGate(snapshot: Snapshot, world: WorldState): FinishGate {
  const blockers: FinishBlocker[] = [];
  if (snapshot.tasks.some((t) => !t.done && !t.optional)) blockers.push("tasks");
  if (world.citizens.some((c) => c.sick)) blockers.push("sick");
  if (snapshot.secretFindings.length > 0) blockers.push("secrets");
  if (world.phase !== "cursed") blockers.push("phase");
  return { ok: blockers.length === 0, blockers };
}

/**
 * Applies the user's declaration. When the gate is closed or the world is already finished, the
 * same world comes back with no events. Otherwise `finished` becomes true and one `finished`
 * event is emitted for the Chronicler.
 */
export function applyFinishDeclaration(
  world: WorldState,
  snapshot: Snapshot,
  ctx: EngineCtx,
): DeriveResult {
  if (world.finished || !finishGate(snapshot, world).ok) return { world, events: [] };
  const events = stampEvents([{ type: "finished" }], world.nextSeq, ctx.nowMs);
  return { world: { ...world, finished: true, nextSeq: world.nextSeq + events.length }, events };
}
