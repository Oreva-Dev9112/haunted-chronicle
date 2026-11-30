// Snapshot diffs for the version 2 Recording format (requirement 19.8). Pure: no I/O, no clock.
// Each list field changes by one splice found by trimming the common prefix and suffix. Items are
// compared by canonical JSON, so order and duplicates survive exactly and no item key is assumed.
import type { Snapshot } from "./types";

export const LIST_FIELDS = ["files", "importEdges", "tasks", "testFailures", "secretFindings"] as const;
export type ListField = (typeof LIST_FIELDS)[number];

/** Replace `remove` items starting at index `at` with `insert`. */
export interface ListSplice<T> {
  at: number;
  remove: number;
  insert: T[];
}

/** Changes from the previous frame's Snapshot. A missing field is unchanged. */
export type SnapshotDiff = {
  projectName?: string;
  omittedFileCount?: number;
} & { [K in ListField]?: ListSplice<Snapshot[K][number]> };

export const DIFF_FIELDS: readonly string[] = ["projectName", "omittedFileCount", ...LIST_FIELDS];

export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      if (obj[k] !== undefined) out[k] = sortKeys(obj[k]);
    }
    return out;
  }
  return value;
}

const canon = (v: unknown): string => JSON.stringify(sortKeys(v));

function spliceOf<T>(prev: readonly T[], next: readonly T[]): ListSplice<T> | undefined {
  const a = prev.map(canon);
  const b = next.map(canon);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const remove = a.length - start - end;
  const insert = next.slice(start, next.length - end);
  if (remove === 0 && insert.length === 0) return undefined;
  return { at: start, remove, insert };
}

/** The diff that turns `prev` into `next`; `{}` when they are equal. */
export function diffSnapshots(prev: Snapshot, next: Snapshot): SnapshotDiff {
  const diff: Record<string, unknown> = {};
  if (prev.projectName !== next.projectName) diff["projectName"] = next.projectName;
  if (prev.omittedFileCount !== next.omittedFileCount) diff["omittedFileCount"] = next.omittedFileCount;
  for (const f of LIST_FIELDS) {
    const s = spliceOf<unknown>(prev[f], next[f]);
    if (s) diff[f] = s;
  }
  return diff as SnapshotDiff;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * Applies an unchecked diff to `prev`. Returns the merged (still unvalidated) value, or an error
 * naming the field under `at` (for example `frames[7].diff.tasks.remove`). Item contents are not
 * checked here; the caller validates the merged Snapshot.
 */
export function applyDiff(prev: Snapshot, raw: unknown, at: string): { merged: unknown } | { error: string } {
  const err = (field: string, reason: string) => ({ error: `invalid field "${at}${field}": ${reason}` });
  if (!isObj(raw)) return { error: `invalid field "${at.slice(0, -1)}": expected object` };
  for (const k of Object.keys(raw)) if (!DIFF_FIELDS.includes(k)) return err(k, "unknown field");
  const merged: Record<string, unknown> = { ...prev };
  if ("projectName" in raw) merged["projectName"] = raw["projectName"];
  if ("omittedFileCount" in raw) merged["omittedFileCount"] = raw["omittedFileCount"];
  for (const f of LIST_FIELDS) {
    if (!(f in raw)) continue;
    const s = raw[f];
    if (!isObj(s)) return err(f, "expected object");
    const list: readonly unknown[] = prev[f];
    if (!isCount(s["at"]) || s["at"] > list.length) return err(`${f}.at`, `expected integer in 0..${list.length}`);
    if (!isCount(s["remove"]) || s["at"] + s["remove"] > list.length) {
      return err(`${f}.remove`, `expected integer in 0..${list.length - s["at"]}`);
    }
    if (!Array.isArray(s["insert"])) return err(`${f}.insert`, "expected array");
    merged[f] = [...list.slice(0, s["at"]), ...(s["insert"] as unknown[]), ...list.slice(s["at"] + s["remove"])];
  }
  return { merged };
}
