import type { ChronicleEntry, Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { CASTLE_TILE } from "@core/layout";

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

/** Evidence detail of a first-change JINX entry that names the changed house itself (see core/chronicle.ts). */
const FIRST_CHANGE_DETAIL = "the Castle: first change";

/**
 * True for entries that have no file of their own and only name a stand-in citizen: the
 * prompt-signal JINX, the "finished" entry, and a first-change JINX whose file was removed (req 30.1).
 */
export function isCastleEntry(entry: ChronicleEntry): boolean {
  if (entry.eventType === "finished") return true;
  return entry.eventType === "first_prompt" && entry.evidence.detail !== FIRST_CHANGE_DETAIL;
}

/** The citizen a Chronicle entry's focus lands on (a house, not a Tombstone), else null. Only such a focus starts the glow (req 29.1). */
export function focusCitizenPathFor(entry: ChronicleEntry, view: Pick<VillageViewModel, "citizens" | "tombstones">): string | null {
  if (isCastleEntry(entry)) return null;
  const path = entry.evidence.path;
  if (entry.eventType === "citizen_died" && view.tombstones.some((t) => t.path === path)) return null;
  return view.citizens.some((c) => c.path === path) ? path : null;
}

/**
 * Where the camera goes for a Chronicle entry (req 15.4): the Tombstone of a "citizen died"
 * entry when that Tombstone exists, else the house of the evidence path, else nowhere.
 * Castle entries (prompt JINX, finished) go to the Castle tile (req 30.1).
 */
export function focusTileFor(entry: ChronicleEntry, view: Pick<VillageViewModel, "citizens" | "tombstones">): Tile | null {
  if (isCastleEntry(entry)) return { ...CASTLE_TILE };
  const path = entry.evidence.path;
  if (entry.eventType === "citizen_died") {
    const grave = view.tombstones.find((t) => t.path === path);
    if (grave) return grave.tile;
  }
  return view.citizens.find((c) => c.path === path)?.tile ?? null;
}
