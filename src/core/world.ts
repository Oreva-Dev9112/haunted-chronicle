// World_Engine: pure derivation of World_State from a Snapshot (req 5.2, 9.5, 9.6, 12.x, 21.x).
// No clock is read here; time arrives through the injected EngineCtx.
import { diffFiles, diffState, stampEvents } from "./events";
import { citizenAppearance } from "./hash";
import { folderOf, layoutVillage } from "./layout";
import { computeSickness } from "./sickness";
import { assignTask } from "./tasks";
import type {
  Castle,
  Citizen,
  District,
  Event,
  Snapshot,
  Tile,
  Tombstone,
  WorldState,
} from "./types";

export interface EngineCtx {
  nowMs: number;
}

/** What the host knew about a file at the moment it died. Plain numbers; the core reads no file system. */
export interface DeathFact {
  firstSeenAtMs?: number;
  sizeBytes?: number;
  importedByCount?: number;
}
/** Death facts keyed by path; only paths that die in this derivation are read. */
export type DeathFacts = Readonly<Record<string, DeathFact | undefined>>;

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** The valid facts of a death at `atMs`: finite and non-negative, and first seen no later than the death. */
function tombstoneFacts(fact: DeathFact | undefined, atMs: number): Pick<Tombstone, "firstSeenAtMs" | "sizeBytes" | "importedByCount"> {
  const out: Pick<Tombstone, "firstSeenAtMs" | "sizeBytes" | "importedByCount"> = {};
  if (!fact) return out;
  if (isCount(fact.firstSeenAtMs)) out.firstSeenAtMs = Math.min(fact.firstSeenAtMs, atMs);
  if (isCount(fact.sizeBytes)) out.sizeBytes = Math.floor(fact.sizeBytes);
  if (isCount(fact.importedByCount)) out.importedByCount = Math.floor(fact.importedByCount);
  return out;
}

export interface DeriveResult {
  world: WorldState;
  events: Event[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Stable id of a task: spec name and line number. */
export function taskId(task: { specName: string; line: number }): string {
  return `${task.specName}:${task.line}`;
}

export function initialWorldState(): WorldState {
  return {
    phase: "cozy",
    jinxSeq: null,
    finished: false,
    nextSeq: 0,
    citizens: [],
    districts: [],
    castle: { taskIds: [], dark: false },
    tombstones: [],
    chronicle: [],
    chronicleOpen: [],
    everSeenPaths: [],
    omittedFileCount: 0,
    openTaskIds: [],
  };
}

/**
 * Prompt_Signal: moves `cozy` to `cursed` once and records the `first_prompt` event seq as
 * `jinxSeq` (req 8.4, 8.9). On a cursed world it is a no-op with no events (req 8.7).
 */
export function applyPromptSignal(world: WorldState, ctx: EngineCtx): DeriveResult {
  return curse(world, ctx, undefined);
}

/**
 * Work_Signal: the first change to a tracked File_Node after start (req 8.1, 8.4). Same JINX as a
 * Prompt_Signal (once, same `jinxSeq` rule); the `first_prompt` event carries the changed `path`
 * so the Chronicler can tell the two apart. No-op with no events on a cursed world (req 8.7).
 */
export function applyWorkSignal(world: WorldState, path: string, ctx: EngineCtx): DeriveResult {
  return curse(world, ctx, path);
}

/**
 * The raw watcher paths that name a File_Node of `before` or `after` (changed, added, or
 * removed), in input order without duplicates. The Tool's own outputs, `.git`, `node_modules`,
 * and gitignored paths are never File_Nodes, so they never count (req 8.1).
 */
export function trackedChanges(paths: readonly string[], before: Snapshot | null, after: Snapshot): string[] {
  const tracked = new Set([...(before?.files ?? []), ...after.files].map((f) => f.path));
  return [...new Set(paths)].filter((p) => tracked.has(p));
}

function curse(world: WorldState, ctx: EngineCtx, path: string | undefined): DeriveResult {
  if (world.phase === "cursed") return { world, events: [] };
  const event: Event =
    path === undefined
      ? { type: "first_prompt", seq: world.nextSeq, atMs: ctx.nowMs }
      : { type: "first_prompt", path, seq: world.nextSeq, atMs: ctx.nowMs };
  return {
    world: {
      ...world,
      phase: "cursed",
      jinxSeq: event.seq,
      nextSeq: world.nextSeq + 1,
    },
    events: [event],
  };
}

/**
 * Derives the World_State for `snapshot`. Pass `previous = null` for the initial scan: it emits
 * no events, so the initial files produce no births (req 24.2, 14.11). Later calls emit events
 * for the changes against `previous`, each with the next `seq` and `atMs = ctx.nowMs`.
 */
export function deriveWorldState(
  snapshot: Snapshot,
  previous: WorldState | null | undefined,
  ctx: EngineCtx,
  /** Base for the initial scan (`previous = null`), e.g. a restored story (req 8.9). Still emits no events. */
  initial?: WorldState,
  /** Size, first-seen time and importer count of the files that die in this derivation (recorded with their tombstones). */
  deathFacts?: DeathFacts,
): DeriveResult {
  const prev = previous ?? null;
  const base = prev ?? initial ?? initialWorldState();
  const paths = [...new Set(snapshot.files.map((f) => f.path))].sort(cmp);
  const present = new Set(paths);

  // Births and deaths (req 24.1-24.3, 24.8-24.10). Deaths take the first seqs of this derivation.
  const changes = diffFiles(
    prev && { paths: prev.citizens.map((c) => c.path).sort(cmp), omittedFileCount: prev.omittedFileCount },
    { paths, omittedFileCount: snapshot.omittedFileCount },
    new Set(base.tombstones.map((t) => t.path)),
  );
  const deathSeq = new Map(changes.died.map((p, i) => [p, base.nextSeq + i]));

  // Tombstones: carried from `previous`, one added per death at the dead Citizen's tile, and
  // removed when the path is re-created (req 21.6, 21.7, 24.4, 24.5, 24.8).
  const died = new Set(changes.died);
  const newTombstones: Tombstone[] = base.citizens
    .filter((c) => died.has(c.path))
    .map((c) => ({
      path: c.path,
      tile: { ...c.tile },
      diedAtEventSeq: deathSeq.get(c.path)!,
      atMs: ctx.nowMs,
      ...tombstoneFacts(deathFacts && Object.prototype.hasOwnProperty.call(deathFacts, c.path) ? deathFacts[c.path] : undefined, ctx.nowMs),
    }));
  const tombstones = [
    ...base.tombstones.filter((t) => !present.has(t.path) && !died.has(t.path)),
    ...newTombstones,
  ]
    .map((t) => ({ ...t, tile: { ...t.tile } }))
    .sort((a, b) => cmp(a.path, b.path));

  const previousTiles = new Map<string, Tile>();
  for (const c of base.citizens) previousTiles.set(c.path, c.tile);

  const layout = layoutVillage({
    paths,
    tombstoneTiles: tombstones.map((t) => t.tile),
    previous: previousTiles,
  });

  const sickness = computeSickness(snapshot);
  const sicknessOrigins = new Set([...sickness.sources, ...sickness.failingTestFiles]);
  const sick = new Set(sickness.sick.filter((p) => present.has(p)));
  const gravestones = new Set(
    snapshot.secretFindings.map((s) => s.path).filter((p) => present.has(p)),
  );

  const citizens: Citizen[] = paths.map((path) => ({
    path,
    ...citizenAppearance(path),
    sick: sick.has(path),
    hasGravestone: gravestones.has(path),
    districtId: folderOf(path),
    tile: layout.tiles.get(path)!,
  }));

  // Tasks: assign each to Districts or the Castle (req 9.2-9.4, 9.7).
  const tasks = [...snapshot.tasks].sort(
    (a, b) => cmp(a.specName, b.specName) || a.line - b.line,
  );
  const folders = [...new Set(paths.map(folderOf))].sort(cmp);
  const districtTasks = new Map<string, { id: string; done: boolean }[]>();
  for (const f of folders) districtTasks.set(f, []);
  const castleTasks: { id: string; done: boolean }[] = [];
  for (const t of tasks) {
    // An optional task never darkens, so it counts as settled.
    const entry = { id: taskId(t), done: t.done || t.optional };
    const a = assignTask(t.text, paths);
    if (a.castle) castleTasks.push(entry);
    else for (const d of a.districts) districtTasks.get(d)?.push(entry);
  }

  const districts: District[] = folders.map((id) => {
    const members = citizens.filter((c) => c.districtId === id);
    const ts = districtTasks.get(id) ?? [];
    const dark = ts.some((t) => !t.done);
    const isSick = members.some((c) => c.sick);
    const freed = !dark && !isSick && !members.some((c) => c.hasGravestone);
    return {
      id,
      citizenPaths: members.map((c) => c.path),
      taskIds: ts.map((t) => t.id),
      dark,
      sick: isSick,
      freed,
      seedAnchor: layout.anchors.get(id)!,
    };
  });

  const castle: Castle = {
    taskIds: castleTasks.map((t) => t.id),
    dark: castleTasks.some((t) => !t.done),
  };

  // The finished flag clears when any problem appears (req 13.5).
  const hasProblem =
    snapshot.tasks.some((t) => !t.done && !t.optional) ||
    citizens.some((c) => c.sick) ||
    snapshot.secretFindings.length > 0;

  const everSeenPaths = [...new Set([...base.everSeenPaths, ...paths])].sort(cmp);

  const openTaskIds = [...new Set(tasks.filter((t) => !t.done && !t.optional).map(taskId))].sort(cmp);

  const world: WorldState = {
    phase: base.phase,
    jinxSeq: base.jinxSeq,
    finished: base.finished && !hasProblem,
    nextSeq: base.nextSeq,
    citizens,
    districts,
    castle,
    tombstones,
    chronicle: base.chronicle,
    chronicleOpen: base.chronicleOpen,
    everSeenPaths,
    omittedFileCount: snapshot.omittedFileCount,
    openTaskIds,
  };
  if (prev === null) return { world, events: [] };

  const secretLines = new Map<string, number>();
  for (const s of snapshot.secretFindings) {
    const line = secretLines.get(s.path);
    if (line === undefined || s.line < line) secretLines.set(s.path, s.line);
  }
  const drafts = [
    ...changes.died.map((path) => ({ type: "citizen_died" as const, path })),
    ...changes.born.map((path) => ({ type: "citizen_born" as const, path })),
    ...diffState(prev, world, {
      sicknessOrigins,
      spreadFrom: sickness.spreadFrom,
      secretLines,
      tasks: tasks.map((t) => ({ id: taskId(t), specName: t.specName, line: t.line, done: t.done })),
    }),
  ];
  const events = stampEvents(drafts, base.nextSeq, ctx.nowMs);
  return { world: { ...world, nextSeq: base.nextSeq + events.length }, events };
}
