import type { ChronicleEntry, Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";

/** A request for the scene camera to look at a tile. `id` grows with every request. */
export interface FocusRequest {
  id: number;
  tile: Tile;
}

let current: FocusRequest | null = null;
const listeners = new Set<() => void>();

/** Ask the scene camera to move to a tile. Repeating the same tile moves it again. */
export function focusCamera(tile: Tile): void {
  current = { id: (current?.id ?? 0) + 1, tile: { q: tile.q, r: tile.r } };
  for (const l of [...listeners]) l();
}

export function getFocusRequest(): FocusRequest | null {
  return current;
}

export function subscribeFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Where the camera goes for a Chronicle entry (req 15.4): the Tombstone of a "citizen died"
 * entry when that Tombstone exists, else the house of the evidence path, else nowhere.
 */
export function focusTileFor(entry: ChronicleEntry, view: Pick<VillageViewModel, "citizens" | "tombstones">): Tile | null {
  const path = entry.evidence.path;
  if (entry.eventType === "citizen_died") {
    const grave = view.tombstones.find((t) => t.path === path);
    if (grave) return grave.tile;
  }
  return view.citizens.find((c) => c.path === path)?.tile ?? null;
}
