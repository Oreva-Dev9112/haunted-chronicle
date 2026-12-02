// Side table of what the scanner learns about each file beyond the Snapshot (task 23.25): its last known size
// and when the tool first saw it. Read when a file dies, so its tombstone can say how long it lived, how big it
// was and how many files imported it. Numbers only, never file contents; the Snapshot and the recording format
// stay as they are. Only the first-seen times are saved (in `.haunted/state.json`); sizes are read again on
// every scan.
import type { Snapshot } from "@core/types";
import type { DeathFacts } from "@core/world";
import type { FileStat } from "./scanner/watch";

interface Entry {
  sizeBytes?: number;
  firstSeenAtMs: number;
}

export class FileFacts {
  private readonly entries = new Map<string, Entry>();

  /** `restored` is the saved first-seen record of a previous run. */
  constructor(restored?: Readonly<Record<string, number>>) {
    if (restored) for (const [path, firstSeenAtMs] of Object.entries(restored)) this.entries.set(path, { firstSeenAtMs });
  }

  /**
   * Records one scan. A file new to the table is first seen now, or, on the first scan of a run (`initial`),
   * at the earlier of now and its file system creation time. A known file keeps its first-seen time.
   * Returns true when a first-seen time was added.
   */
  observe(snapshot: Snapshot, stats: ReadonlyMap<string, FileStat>, nowMs: number, initial: boolean): boolean {
    let added = false;
    for (const { path } of snapshot.files) {
      const stat = stats.get(path);
      const known = this.entries.get(path);
      if (known) {
        if (stat) known.sizeBytes = stat.sizeBytes;
        continue;
      }
      const birth = stat && stat.birthtimeMs > 0 && stat.birthtimeMs <= nowMs ? stat.birthtimeMs : nowMs;
      this.entries.set(path, { firstSeenAtMs: initial ? Math.min(birth, nowMs) : nowMs, ...(stat ? { sizeBytes: stat.sizeBytes } : {}) });
      added = true;
    }
    return added;
  }

  /**
   * Facts of the files that are in `previous` but not in `next` (they died): size and first-seen time from the
   * table, and how many distinct files imported each one in `previous`.
   */
  deathFacts(previous: Snapshot | null, next: Snapshot): DeathFacts {
    const out: Record<string, { firstSeenAtMs?: number; sizeBytes?: number; importedByCount: number }> = Object.create(null) as Record<
      string,
      { firstSeenAtMs?: number; sizeBytes?: number; importedByCount: number }
    >;
    if (!previous) return out;
    const now = new Set(next.files.map((f) => f.path));
    const before = new Set(previous.files.map((f) => f.path));
    const importers = new Map<string, Set<string>>();
    for (const e of previous.importEdges) {
      if (e.from === e.to || !before.has(e.from) || !before.has(e.to)) continue;
      (importers.get(e.to) ?? importers.set(e.to, new Set()).get(e.to)!).add(e.from);
    }
    for (const { path } of previous.files) {
      if (now.has(path)) continue;
      const entry = this.entries.get(path);
      out[path] = {
        importedByCount: importers.get(path)?.size ?? 0,
        ...(entry ? { firstSeenAtMs: entry.firstSeenAtMs, ...(entry.sizeBytes === undefined ? {} : { sizeBytes: entry.sizeBytes }) } : {}),
      };
    }
    return out;
  }

  /** Drops the files that are not in `snapshot` (dead files keep their facts in their tombstone). Returns true when any went. */
  prune(snapshot: Snapshot): boolean {
    const present = new Set(snapshot.files.map((f) => f.path));
    let removed = false;
    for (const path of [...this.entries.keys()]) {
      if (!present.has(path)) {
        this.entries.delete(path);
        removed = true;
      }
    }
    return removed;
  }

  /** The first-seen times, for `.haunted/state.json`. */
  firstSeenRecord(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [path, e] of this.entries) out[path] = e.firstSeenAtMs;
    return out;
  }
}
