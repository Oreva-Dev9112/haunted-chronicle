// Event derivation between consecutive World_States (req 14.9, 14.11, 21.6, 24.x).
// Pure: time arrives as `nowMs` from the caller's EngineCtx; no clock is read here.
import type { Event, WorldState } from "./types";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An Event before it receives its `seq` and `atMs`. */
export type EventDraft = DistributiveOmit<Event, "seq" | "atMs">;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Gives each draft the next `seq` from `startSeq` and `atMs = nowMs`, in order. */
export function stampEvents(drafts: readonly EventDraft[], startSeq: number, nowMs: number): Event[] {
  return drafts.map((d, i) => ({ ...d, seq: startSeq + i, atMs: nowMs }) as Event);
}

export interface FileWindow {
  /** Path-sorted File_Node paths of a Snapshot. */
  paths: readonly string[];
  /** Files past the 300-file window (req 2.5). */
  omittedFileCount: number;
}

/**
 * True when `path`, absent from `win`, may still exist past the window's cut-off. The Scanner keeps
 * the first files in path-sorted order, so an omitted file sorts after the last included path.
 */
function mayBeOutsideWindow(path: string, win: FileWindow): boolean {
  if (win.omittedFileCount <= 0) return false;
  const last = win.paths[win.paths.length - 1];
  return last === undefined || cmp(path, last) > 0;
}

export interface FileChanges {
  /** Paths that were created (or re-created), sorted. */
  born: string[];
  /** Paths that were deleted, sorted. */
  died: string[];
}

/**
 * Births and deaths between two consecutive Snapshots (req 24.1, 24.3, 24.8, 24.9, 24.10).
 * `previous` is null for the initial scan, which yields no births (req 24.2, 14.11).
 * A path that leaves or enters the 300-file window without being deleted or created yields
 * nothing. A path holding a Tombstone that appears again is always a birth (req 24.8).
 */
export function diffFiles(
  previous: FileWindow | null,
  next: FileWindow,
  tombstonePaths: ReadonlySet<string>,
): FileChanges {
  if (previous === null) return { born: [], died: [] };
  const before = new Set(previous.paths);
  const after = new Set(next.paths);
  const born: string[] = [];
  const died: string[] = [];
  for (const p of next.paths) {
    if (before.has(p)) continue;
    if (tombstonePaths.has(p) || !mayBeOutsideWindow(p, previous)) born.push(p);
  }
  for (const p of previous.paths) {
    if (after.has(p)) continue;
    if (!mayBeOutsideWindow(p, next)) died.push(p);
  }
  return { born: born.sort(cmp), died: died.sort(cmp) };
}

export interface StateEventInput {
  /** Sickness_Sources and failing Test_Files of the new Snapshot. */
  sicknessOrigins: ReadonlySet<string>;
  /** For each sick-by-import path: the sick path it imports. */
  spreadFrom: Readonly<Record<string, string>>;
  /** First secret finding line per path in the new Snapshot. */
  secretLines: ReadonlyMap<string, number>;
  /** Tasks of the new Snapshot. */
  tasks: readonly { id: string; specName: string; line: number; done: boolean }[];
}

/**
 * Sickness, healing, secret, freed, and task events from `previous` to `next`, in a fixed order.
 * A Citizen that died is neither healed nor stripped of its secret; its death covers it.
 */
export function diffState(
  previous: WorldState,
  next: WorldState,
  input: StateEventInput,
): EventDraft[] {
  const drafts: EventDraft[] = [];
  const prevCitizens = new Map(previous.citizens.map((c) => [c.path, c]));
  const prevDistricts = new Map(previous.districts.map((d) => [d.id, d]));
  const prevOpen = new Set(previous.openTaskIds);

  for (const t of input.tasks) {
    if (t.done && prevOpen.has(t.id)) {
      drafts.push({ type: "task_ticked", specName: t.specName, line: t.line });
    }
  }
  for (const c of next.citizens) {
    const before = prevCitizens.get(c.path);
    if (c.sick && !before?.sick) {
      const from = input.spreadFrom[c.path];
      if (input.sicknessOrigins.has(c.path) || from === undefined) {
        drafts.push({ type: "citizen_sick", path: c.path });
      } else {
        drafts.push({ type: "sickness_spread", path: c.path, fromPath: from });
      }
    }
  }
  for (const c of next.citizens) {
    if (!c.sick && prevCitizens.get(c.path)?.sick) drafts.push({ type: "citizen_healed", path: c.path });
  }
  for (const c of next.citizens) {
    if (c.hasGravestone && !prevCitizens.get(c.path)?.hasGravestone) {
      drafts.push({ type: "secret_found", path: c.path, line: input.secretLines.get(c.path) ?? 1 });
    }
  }
  for (const c of next.citizens) {
    if (!c.hasGravestone && prevCitizens.get(c.path)?.hasGravestone) {
      drafts.push({ type: "secret_removed", path: c.path });
    }
  }
  for (const d of next.districts) {
    const before = prevDistricts.get(d.id);
    if (d.freed && before !== undefined && !before.freed) {
      drafts.push({ type: "district_freed", districtId: d.id });
    }
  }
  return drafts;
}
