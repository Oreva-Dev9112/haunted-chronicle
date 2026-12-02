// Shared HTTP contract for `GET /api/state`. The MCP client validates replies at this trust
// boundary with `parseStateResponse`, which never throws.
import { validateSnapshot } from "./snapshot";
import type {
  Castle,
  ChronicleEntry,
  Citizen,
  District,
  Event,
  EventType,
  OpenGroup,
  Problem,
  Snapshot,
  Tile,
  Tombstone,
  WorldState,
} from "./types";

export interface StateResponse {
  snapshot: Snapshot;
  world: WorldState;
  problems: Problem[];
  serverTimeMs: number;
}

export type StateResponseParseResult = { response: StateResponse } | { error: string };

export class FieldError extends Error {
  constructor(readonly field: string, reason: string) {
    super(`invalid field "${field}": ${reason}`);
  }
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

function obj(v: unknown, at: string): Obj {
  if (!isObj(v)) throw new FieldError(at, "expected object");
  return v;
}

function str(o: Obj, key: string, at: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new FieldError(at + key, "expected string");
  return v;
}

function num(o: Obj, key: string, at: string): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new FieldError(at + key, "expected number");
  return v;
}

function int(o: Obj, key: string, at: string): number {
  const v = num(o, key, at);
  if (!Number.isInteger(v) || v < 0) throw new FieldError(at + key, "expected non-negative integer");
  return v;
}

function intOrNull(o: Obj, key: string, at: string): number | null {
  return o[key] === null ? null : int(o, key, at);
}

function bool(o: Obj, key: string, at: string): boolean {
  const v = o[key];
  if (typeof v !== "boolean") throw new FieldError(at + key, "expected boolean");
  return v;
}

function oneOf<T extends string>(o: Obj, key: string, at: string, allowed: readonly T[]): T {
  const v = str(o, key, at);
  if (!(allowed as readonly string[]).includes(v)) {
    throw new FieldError(at + key, `expected one of ${allowed.join(", ")}`);
  }
  return v as T;
}

function list<T>(o: Obj, key: string, at: string, each: (item: unknown, path: string) => T): T[] {
  const v = o[key];
  if (!Array.isArray(v)) throw new FieldError(at + key, "expected array");
  return v.map((item, i) => each(item, `${at}${key}[${i}]`));
}

function strList(o: Obj, key: string, at: string): string[] {
  return list(o, key, at, (v, p) => {
    if (typeof v !== "string") throw new FieldError(p, "expected string");
    return v;
  });
}

const EVENT_TYPES: readonly EventType[] = [
  "first_prompt",
  "citizen_sick",
  "sickness_spread",
  "citizen_healed",
  "secret_found",
  "secret_removed",
  "district_freed",
  "task_ticked",
  "citizen_born",
  "citizen_died",
  "finished",
];

function tile(v: unknown, at: string): Tile {
  const o = obj(v, at);
  const p = at + ".";
  const q = num(o, "q", p);
  const r = num(o, "r", p);
  if (!Number.isInteger(q)) throw new FieldError(p + "q", "expected integer");
  if (!Number.isInteger(r)) throw new FieldError(p + "r", "expected integer");
  return { q, r };
}

function citizen(v: unknown, at: string): Citizen {
  const o = obj(v, at);
  const p = at + ".";
  return {
    path: str(o, "path", p),
    seed: num(o, "seed", p),
    name: str(o, "name", p),
    faceVariant: int(o, "faceVariant", p),
    houseModel: int(o, "houseModel", p),
    houseColor: num(o, "houseColor", p),
    sick: bool(o, "sick", p),
    hasGravestone: bool(o, "hasGravestone", p),
    districtId: str(o, "districtId", p),
    tile: tile(o.tile, p + "tile"),
  };
}

function district(v: unknown, at: string): District {
  const o = obj(v, at);
  const p = at + ".";
  return {
    id: str(o, "id", p),
    citizenPaths: strList(o, "citizenPaths", p),
    taskIds: strList(o, "taskIds", p),
    dark: bool(o, "dark", p),
    sick: bool(o, "sick", p),
    freed: bool(o, "freed", p),
    seedAnchor: tile(o.seedAnchor, p + "seedAnchor"),
  };
}

function castle(v: unknown, at: string): Castle {
  const o = obj(v, at);
  return { taskIds: strList(o, "taskIds", at + "."), dark: bool(o, "dark", at + ".") };
}

export function tombstone(v: unknown, at: string): Tombstone {
  const o = obj(v, at);
  const p = at + ".";
  const t: Tombstone = {
    path: str(o, "path", p),
    tile: tile(o.tile, p + "tile"),
    diedAtEventSeq: int(o, "diedAtEventSeq", p),
    atMs: num(o, "atMs", p),
  };
  // Death facts are optional (old saves, recordings and the demo have none).
  if (o.firstSeenAtMs !== undefined) {
    const v = num(o, "firstSeenAtMs", p);
    if (v < 0 || v > t.atMs) throw new FieldError(p + "firstSeenAtMs", "expected a time between 0 and atMs");
    t.firstSeenAtMs = v;
  }
  if (o.sizeBytes !== undefined) t.sizeBytes = int(o, "sizeBytes", p);
  if (o.importedByCount !== undefined) t.importedByCount = int(o, "importedByCount", p);
  return t;
}

export function chronicleEntry(v: unknown, at: string): ChronicleEntry {
  const o = obj(v, at);
  const p = at + ".";
  const ev = obj(o.evidence, p + "evidence");
  const ep = p + "evidence.";
  const evidence: ChronicleEntry["evidence"] = { path: str(ev, "path", ep) };
  if (ev.line !== undefined) evidence.line = int(ev, "line", ep);
  if (ev.detail !== undefined) evidence.detail = str(ev, "detail", ep);
  return {
    seq: int(o, "seq", p),
    atMs: num(o, "atMs", p),
    eventType: oneOf(o, "eventType", p, EVENT_TYPES),
    text: str(o, "text", p),
    evidence,
    representedCount: int(o, "representedCount", p),
  };
}

function event(v: unknown, at: string): Event {
  const o = obj(v, at);
  const p = at + ".";
  const base = { seq: int(o, "seq", p), atMs: num(o, "atMs", p) };
  const type = oneOf(o, "type", p, EVENT_TYPES);
  switch (type) {
    case "first_prompt":
      return o.path === undefined ? { ...base, type } : { ...base, type, path: str(o, "path", p) };
    case "finished":
      return { ...base, type };
    case "citizen_sick":
    case "citizen_healed":
    case "secret_removed":
    case "citizen_born":
    case "citizen_died":
      return { ...base, type, path: str(o, "path", p) };
    case "sickness_spread":
      return { ...base, type, path: str(o, "path", p), fromPath: str(o, "fromPath", p) };
    case "secret_found":
      return { ...base, type, path: str(o, "path", p), line: int(o, "line", p) };
    case "district_freed":
      return { ...base, type, districtId: str(o, "districtId", p) };
    case "task_ticked":
      return { ...base, type, specName: str(o, "specName", p), line: int(o, "line", p) };
  }
}

export function openGroup(v: unknown, at: string): OpenGroup {
  const o = obj(v, at);
  const p = at + ".";
  return {
    type: oneOf(o, "type", p, EVENT_TYPES),
    anchorAtMs: num(o, "anchorAtMs", p),
    events: list(o, "events", p, event),
  };
}

function world(v: unknown, at: string): WorldState {
  const o = obj(v, at);
  const p = at + ".";
  return {
    phase: oneOf(o, "phase", p, ["cozy", "cursed"] as const),
    jinxSeq: intOrNull(o, "jinxSeq", p),
    finished: bool(o, "finished", p),
    nextSeq: int(o, "nextSeq", p),
    citizens: list(o, "citizens", p, citizen),
    districts: list(o, "districts", p, district),
    castle: castle(o.castle, p + "castle"),
    tombstones: list(o, "tombstones", p, tombstone),
    chronicle: list(o, "chronicle", p, chronicleEntry),
    chronicleOpen: list(o, "chronicleOpen", p, openGroup),
    everSeenPaths: strList(o, "everSeenPaths", p),
    omittedFileCount: int(o, "omittedFileCount", p),
    openTaskIds: strList(o, "openTaskIds", p),
  };
}

const PROBLEM_KINDS: readonly Problem["kind"][] = ["sickness_source", "sick_by_import", "secret", "task"];

function problem(v: unknown, at: string): Problem {
  const o = obj(v, at);
  const p = at + ".";
  const path = o.path === null ? null : str(o, "path", p);
  return {
    kind: oneOf(o, "kind", p, PROBLEM_KINDS),
    path,
    line: intOrNull(o, "line", p),
    description: str(o, "description", p),
  };
}

function build(raw: unknown): StateResponse {
  const o = obj(raw, "(root)");
  const snap = validateSnapshot(o.snapshot, "snapshot.");
  if ("error" in snap) throw new Error(snap.error);
  return {
    snapshot: snap.snapshot,
    world: world(o.world, "world"),
    problems: list(o, "problems", "", problem),
    serverTimeMs: num(o, "serverTimeMs", ""),
  };
}

/**
 * Validates an untrusted `/api/state` reply. Accepts JSON text or an already-parsed value.
 * Never throws: a bad shape returns `{ error }` naming the first invalid field.
 */
export function parseStateResponse(input: unknown): StateResponseParseResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { error: 'invalid field "(root)": not valid JSON' };
    }
  }
  try {
    return { response: build(raw) };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("invalid field")) return { error: e.message };
    return { error: 'invalid field "(root)": unreadable' };
  }
}

/** Reply of `GET /api/finish-status` (read-only, no token). */
export interface FinishStatusResponse {
  finished: boolean;
  canFinish: boolean;
}

export type FinishStatusParseResult = { response: FinishStatusResponse } | { error: string };

/** Validates an untrusted `/api/finish-status` reply (JSON text or parsed value). Never throws. */
export function parseFinishStatus(input: unknown): FinishStatusParseResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { error: 'invalid field "(root)": not valid JSON' };
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { error: 'invalid field "(root)": expected an object' };
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.finished !== "boolean") return { error: 'invalid field "finished": expected a boolean' };
  if (typeof o.canFinish !== "boolean") return { error: 'invalid field "canFinish": expected a boolean' };
  return { response: { finished: o.finished, canFinish: o.canFinish } };
}
