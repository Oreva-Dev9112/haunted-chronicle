// What the Chronicler orb has been asked to do (task 23.24): small fixed-size queues, written by the scene's detectors
// (newly sick, healed, new Tombstone) and the page's focus listener, read by the orb director and the storm. Presentation
// only, never WorldState and never saved. Allocation-free once built: plain arrays of fixed length and typed arrays.
//
// Times are the R3F clock's ms (as in orbWatch.ts). A command is pushed with atMs = -1 ("not stamped yet") and the first
// frame that sees it stamps it with that frame's time, so writers outside the render loop need no clock.

/** Most commands each queue holds; a push onto a full queue drops the oldest. */
export const QUEUE_CAP = 16;

export interface CommandQueue {
  n: number;
  path: string[];
  /** Stamp time, or -1 before the first frame stamped it. */
  atMs: Float64Array;
  /** Sick queue: when the zap says the lightning may be requested (-1: not scheduled by the orb yet). */
  landMs: Float64Array;
  /** The orb has started its zap for this entry. */
  taken: Uint8Array;
}

export const newQueue = (): CommandQueue => ({ n: 0, path: new Array<string>(QUEUE_CAP).fill(""), atMs: new Float64Array(QUEUE_CAP), landMs: new Float64Array(QUEUE_CAP), taken: new Uint8Array(QUEUE_CAP) });

export function queuePush(q: CommandQueue, path: string, atMs = -1): void {
  if (q.n === QUEUE_CAP) queueRemove(q, 0);
  const i = q.n++;
  q.path[i] = path;
  q.atMs[i] = atMs;
  q.landMs[i] = -1;
  q.taken[i] = 0;
}
export function queueRemove(q: CommandQueue, i: number): void {
  for (let j = i; j < q.n - 1; j++) {
    q.path[j] = q.path[j + 1]!;
    q.atMs[j] = q.atMs[j + 1]!;
    q.landMs[j] = q.landMs[j + 1]!;
    q.taken[j] = q.taken[j + 1]!;
  }
  if (q.n > 0) q.n--;
}
export function queueFind(q: CommandQueue, path: string): number {
  for (let i = 0; i < q.n; i++) if (q.path[i] === path) return i;
  return -1;
}
export function queueClear(q: CommandQueue): void {
  q.n = 0;
}

export interface OrbCommands {
  /** Newly sick houses waiting for a zap and then their lightning strike. */
  sick: CommandQueue;
  /** Healed Citizens to visit. */
  heal: CommandQueue;
  /** New Tombstones to hover over. */
  tomb: CommandQueue;
  /** The latest `focus` request (the MCP root cause), "" for none. */
  focusPath: string;
  focusAtMs: number;
  /** Wall time (performance.now ms) the focus request arrived, for dropping a stale one. */
  focusWallMs: number;
  /** Director_Mode's orb shot asks the orb to start a stare now (on a visible Citizen) instead of waiting for its next one (task 23.27). */
  stareNow: boolean;
}

export const orbCommands: OrbCommands = { sick: newQueue(), heal: newQueue(), tomb: newQueue(), focusPath: "", focusAtMs: -1, focusWallMs: 0, stareNow: false };

/** A `focus` request from the village server (task 23.24). Only the latest one is kept. */
export function pushFocus(path: string, wallMs: number = typeof performance === "undefined" ? 0 : performance.now()): void {
  orbCommands.focusPath = path;
  orbCommands.focusAtMs = -1;
  orbCommands.focusWallMs = wallMs;
}
export function clearFocus(): void {
  orbCommands.focusPath = "";
  orbCommands.focusAtMs = -1;
}
/** A focus request this old (ms of wall time) is dropped unserved: the orb was not on screen to act on it. */
export const FOCUS_STALE_MS = 3000;

function stampQueue(q: CommandQueue, nowMs: number): void {
  for (let i = 0; i < q.n; i++) if (q.atMs[i]! < 0) q.atMs[i] = nowMs;
}
/** Stamps every unstamped command with `nowMs`. */
export function stampCommands(c: OrbCommands, nowMs: number): void {
  stampQueue(c.sick, nowMs);
  stampQueue(c.heal, nowMs);
  stampQueue(c.tomb, nowMs);
  if (c.focusPath !== "" && c.focusAtMs < 0) c.focusAtMs = nowMs;
}

/** Nothing queued: the orb is not on screen (Cozy view) or the test starts over. */
export function resetOrbCommands(c: OrbCommands = orbCommands): void {
  queueClear(c.sick);
  queueClear(c.heal);
  queueClear(c.tomb);
  c.stareNow = false;
  clearFocus();
}

/**
 * The sick queue entry whose lightning is due at `nowMs`: the orb's zap says so (landMs reached), or the entry has waited
 * `deadlineMs` without the orb getting to it (the orb is busy or not drawn). -1 when none is due.
 */
export function dueSick(c: OrbCommands, nowMs: number, deadlineMs: number): number {
  const q = c.sick;
  for (let i = 0; i < q.n; i++) {
    if (q.atMs[i]! < 0) continue;
    if (q.landMs[i]! >= 0 ? nowMs >= q.landMs[i]! : nowMs - q.atMs[i]! >= deadlineMs) return i;
  }
  return -1;
}
