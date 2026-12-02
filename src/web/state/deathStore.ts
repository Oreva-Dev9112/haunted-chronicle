// Shared presentation state of the death and revival scenes (task 23.26): which houses are rising back out of the ground
// or sinking into it (read by Houses and the Villagers) and the bell the scene asks the sound to toll. Never WorldState,
// never saved.
import type { Tile } from "@core/types";

/** Path -> scene-clock ms at which its house started to rise (a file that came back). Empty almost always. */
export const houseRises = new Map<string, number>();
/** Path -> scene-clock ms at which its house started to sink (a file that died). Empty almost always. */
export const houseSinks = new Map<string, number>();

/** A house of a file that just died: Houses keeps drawing it at its old tile (in the instanced mesh of its model) while it sinks. */
export interface DyingHouse {
  path: string;
  tile: Tile;
  /** Kit model the house had. */
  model: number;
  /** Its night tint (linear rgb), so it matches its neighbours while it sinks. */
  color: [number, number, number];
}
let dying: readonly DyingHouse[] = [];
const dyingListeners = new Set<() => void>();
export const getDyingHouses = (): readonly DyingHouse[] => dying;
export function setDyingHouses(next: readonly DyingHouse[]): void {
  dying = next;
  for (const l of dyingListeners) l();
}
export function subscribeDyingHouses(l: () => void): () => void {
  dyingListeners.add(l);
  return () => {
    dyingListeners.delete(l);
  };
}

export interface BellEvent {
  /** Seconds from now until the toll. */
  delaySec: number;
}
type BellListener = (e: BellEvent) => void;
const listeners = new Set<BellListener>();
/** The sound listens here. It tolls once per event, and only when the user turned sound on. */
export function onBell(l: BellListener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function emitBell(delaySec = 0): void {
  for (const l of listeners) l({ delaySec });
}

/** Test helper and scene teardown. */
export function resetDeathStore(): void {
  houseRises.clear();
  houseSinks.clear();
  if (dying.length > 0) setDyingHouses([]);
  listeners.clear();
}
