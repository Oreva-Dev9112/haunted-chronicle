// Saved story (`.haunted/state.json`, req 8.9): the Phase, JINX state, Chronicle, and Finished flag
// that survive a restart, plus Tombstones (path, tile, time; req 24.5, 24.6). The file never holds file
// contents, secret values, or the finish token: Chronicle entries carry only paths, lines, and
// fixed detail strings. `parseStory` never throws.
import { chronicleEntry, FieldError, openGroup, tombstone } from "./api";
import type { ChronicleEntry, Event, OpenGroup, Phase, Tombstone, WorldState } from "./types";
import { initialWorldState } from "./world";

export const STORY_VERSION = 1;

export interface PersistedStory {
  version: 1;
  projectRoot: string;
  phase: Phase;
  jinxSeq: number | null;
  nextSeq: number;
  chronicle: ChronicleEntry[];
  /** Chronicle groups not yet closed; the first tick after a restart closes them. */
  chronicleOpen?: OpenGroup[];
  /** Tombstones of deleted files (older files lack this: empty). */
  tombstones?: Tombstone[];
  /**
   * When the tool first saw each existing file (path to ms), so a file's age survives a restart.
   * Numbers only, kept for files that still exist (older files lack this).
   */
  fileFirstSeen?: Record<string, number>;
  finished: boolean;
  savedAtMs: number;
}

export type StoryParseResult = { story: PersistedStory } | { error: string };

/** The persisted fields of a world. */
export function storyOf(
  world: WorldState,
  projectRoot: string,
  savedAtMs: number,
  fileFirstSeen?: Record<string, number>,
): PersistedStory {
  return {
    ...(fileFirstSeen === undefined ? {} : { fileFirstSeen }),
    version: STORY_VERSION,
    projectRoot,
    phase: world.phase,
    jinxSeq: world.jinxSeq,
    nextSeq: world.nextSeq,
    chronicle: world.chronicle,
    chronicleOpen: world.chronicleOpen,
    tombstones: world.tombstones,
    finished: world.finished,
    savedAtMs,
  };
}

/** True when the persisted fields of two worlds are equal (by identity of the arrays). */
export function sameStory(a: WorldState, b: WorldState): boolean {
  return (
    a.phase === b.phase &&
    a.jinxSeq === b.jinxSeq &&
    a.nextSeq === b.nextSeq &&
    a.chronicle === b.chronicle &&
    a.chronicleOpen === b.chronicleOpen &&
    sameTombstones(a.tombstones, b.tombstones) &&
    a.finished === b.finished
  );
}

function sameTombstones(a: readonly Tombstone[], b: readonly Tombstone[]): boolean {
  return (
    a.length === b.length &&
    a.every((t, i) => {
      const u = b[i]!;
      return (
        t.path === u.path &&
        t.tile.q === u.tile.q &&
        t.tile.r === u.tile.r &&
        t.atMs === u.atMs &&
        t.diedAtEventSeq === u.diedAtEventSeq &&
        t.firstSeenAtMs === u.firstSeenAtMs &&
        t.sizeBytes === u.sizeBytes &&
        t.importedByCount === u.importedByCount
      );
    })
  );
}

/** Stable 2-space JSON with a trailing newline. Only the known fields, in a fixed order. */
export function printStory(story: PersistedStory): string {
  const out: PersistedStory = {
    version: STORY_VERSION,
    projectRoot: story.projectRoot,
    phase: story.phase,
    jinxSeq: story.jinxSeq,
    nextSeq: story.nextSeq,
    chronicle: story.chronicle.map((e) => ({
      seq: e.seq,
      atMs: e.atMs,
      eventType: e.eventType,
      text: e.text,
      evidence: {
        path: e.evidence.path,
        ...(e.evidence.line === undefined ? {} : { line: e.evidence.line }),
        ...(e.evidence.detail === undefined ? {} : { detail: e.evidence.detail }),
      },
      representedCount: e.representedCount,
    })),
    chronicleOpen: (story.chronicleOpen ?? []).map((g) => ({
      type: g.type,
      anchorAtMs: g.anchorAtMs,
      events: g.events.map(({ type, seq, atMs, ...rest }) => ({ type, seq, atMs, ...rest }) as Event),
    })),
    tombstones: [...(story.tombstones ?? [])]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((t) => ({
        path: t.path,
        tile: { q: t.tile.q, r: t.tile.r },
        diedAtEventSeq: t.diedAtEventSeq,
        atMs: t.atMs,
        ...(t.firstSeenAtMs === undefined ? {} : { firstSeenAtMs: t.firstSeenAtMs }),
        ...(t.sizeBytes === undefined ? {} : { sizeBytes: t.sizeBytes }),
        ...(t.importedByCount === undefined ? {} : { importedByCount: t.importedByCount }),
      })),
    ...(story.fileFirstSeen === undefined
      ? {}
      : { fileFirstSeen: Object.fromEntries(Object.entries(story.fileFirstSeen).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }),
    finished: story.finished,
    savedAtMs: story.savedAtMs,
  };
  return JSON.stringify(out, null, 2) + "\n";
}

type Obj = Record<string, unknown>;

function build(raw: unknown): PersistedStory {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new FieldError("(root)", "expected object");
  const o = raw as Obj;
  if (o.version !== STORY_VERSION) throw new FieldError("version", `expected ${STORY_VERSION}`);
  if (typeof o.projectRoot !== "string" || o.projectRoot === "") throw new FieldError("projectRoot", "expected string");
  if (o.phase !== "cozy" && o.phase !== "cursed") throw new FieldError("phase", "expected one of cozy, cursed");
  const nonNegInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (!nonNegInt(o.nextSeq)) throw new FieldError("nextSeq", "expected non-negative integer");
  const nextSeq = o.nextSeq;
  let jinxSeq: number | null;
  if (o.phase === "cozy") {
    if (o.jinxSeq !== null) throw new FieldError("jinxSeq", "expected null while cozy");
    jinxSeq = null;
  } else {
    if (!nonNegInt(o.jinxSeq) || o.jinxSeq >= nextSeq) throw new FieldError("jinxSeq", "expected a seq below nextSeq");
    jinxSeq = o.jinxSeq;
  }
  if (!Array.isArray(o.chronicle)) throw new FieldError("chronicle", "expected array");
  const chronicle = o.chronicle.map((v, i) => chronicleEntry(v, `chronicle[${i}]`));
  chronicle.forEach((e, i) => {
    if (e.seq >= nextSeq) throw new FieldError(`chronicle[${i}].seq`, "expected a seq below nextSeq");
  });
  let chronicleOpen: OpenGroup[] = [];
  if (o.chronicleOpen !== undefined) {
    if (!Array.isArray(o.chronicleOpen)) throw new FieldError("chronicleOpen", "expected array");
    chronicleOpen = o.chronicleOpen.map((v, i) => openGroup(v, `chronicleOpen[${i}]`));
    chronicleOpen.forEach((g, i) =>
      g.events.forEach((e, j) => {
        if (e.seq >= nextSeq) throw new FieldError(`chronicleOpen[${i}].events[${j}].seq`, "expected a seq below nextSeq");
      }),
    );
  }
  let tombstones: Tombstone[] = [];
  if (o.tombstones !== undefined) {
    if (!Array.isArray(o.tombstones)) throw new FieldError("tombstones", "expected array");
    const seen = new Set<string>();
    tombstones = o.tombstones.map((v, i) => {
      const t = tombstone(v, `tombstones[${i}]`);
      if (t.path === "") throw new FieldError(`tombstones[${i}].path`, "expected non-empty string");
      if (t.atMs < 0) throw new FieldError(`tombstones[${i}].atMs`, "expected non-negative number");
      if (t.diedAtEventSeq >= nextSeq) throw new FieldError(`tombstones[${i}].diedAtEventSeq`, "expected a seq below nextSeq");
      if (!Number.isInteger(t.tile.q) || !Number.isInteger(t.tile.r)) throw new FieldError(`tombstones[${i}].tile`, "expected integer tile");
      if (seen.has(t.path)) throw new FieldError(`tombstones[${i}].path`, "duplicate path");
      seen.add(t.path);
      return t;
    });
  }
  let fileFirstSeen: Record<string, number> | undefined;
  if (o.fileFirstSeen !== undefined) {
    if (o.fileFirstSeen === null || typeof o.fileFirstSeen !== "object" || Array.isArray(o.fileFirstSeen)) {
      throw new FieldError("fileFirstSeen", "expected object");
    }
    fileFirstSeen = {};
    for (const [k, v] of Object.entries(o.fileFirstSeen as Obj)) {
      if (k === "" || typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        throw new FieldError(`fileFirstSeen[${JSON.stringify(k)}]`, "expected non-negative number");
      }
      fileFirstSeen[k] = v;
    }
  }
  if (typeof o.finished !== "boolean") throw new FieldError("finished", "expected boolean");
  if (o.finished && o.phase !== "cursed") throw new FieldError("finished", "expected false while cozy");
  if (typeof o.savedAtMs !== "number" || !Number.isFinite(o.savedAtMs)) throw new FieldError("savedAtMs", "expected number");
  return {
    version: STORY_VERSION,
    projectRoot: o.projectRoot,
    phase: o.phase,
    jinxSeq,
    nextSeq,
    chronicle,
    chronicleOpen,
    tombstones,
    ...(fileFirstSeen === undefined ? {} : { fileFirstSeen }),
    finished: o.finished,
    savedAtMs: o.savedAtMs,
  };
}

/** Validates untrusted saved-story JSON text or a parsed value. Never throws. */
export function parseStory(input: unknown): StoryParseResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { error: 'invalid field "(root)": not valid JSON' };
    }
  }
  try {
    return { story: build(raw) };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("invalid field")) return { error: e.message };
    return { error: 'invalid field "(root)": unreadable' };
  }
}

/** The base world for the first derivation after a restart (no citizens; restored tombstones). */
export function seedWorld(story: PersistedStory): WorldState {
  return {
    ...initialWorldState(),
    phase: story.phase,
    jinxSeq: story.jinxSeq,
    nextSeq: story.nextSeq,
    chronicle: story.chronicle,
    chronicleOpen: story.chronicleOpen ?? [],
    tombstones: (story.tombstones ?? []).map((t) => ({ ...t, tile: { ...t.tile } })),
    everSeenPaths: (story.tombstones ?? []).map((t) => t.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    finished: story.finished,
  };
}
