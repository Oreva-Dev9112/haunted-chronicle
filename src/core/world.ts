// World_Engine: pure derivation of World_State from a Snapshot (req 5.2, 9.5, 9.6, 12.x, 21.x).
// No clock is read here; time arrives through the injected EngineCtx.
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
  WorldState,
} from "./types";

export interface EngineCtx {
  nowMs: number;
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
  };
}

/**
 * Prompt_Signal: moves `cozy` to `cursed` once and records the `first_prompt` event seq as
 * `jinxSeq` (req 8.4, 8.9). On a cursed world it is a no-op with no events (req 8.7).
 */
export function applyPromptSignal(world: WorldState, ctx: EngineCtx): DeriveResult {
  if (world.phase === "cursed") return { world, events: [] };
  const event: Event = { type: "first_prompt", seq: world.nextSeq, atMs: ctx.nowMs };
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

export function deriveWorldState(
  snapshot: Snapshot,
  previous: WorldState | null,
  _ctx: EngineCtx,
): DeriveResult {
  const base = previous ?? initialWorldState();
  const paths = [...new Set(snapshot.files.map((f) => f.path))].sort(cmp);
  const present = new Set(paths);

  // Tombstones are carried from `previous`; a re-created path loses its Tombstone (req 21.6, 21.7).
  const tombstones = base.tombstones
    .filter((t) => !present.has(t.path))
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
    const entry = { id: taskId(t), done: t.done };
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
    snapshot.tasks.some((t) => !t.done) ||
    citizens.some((c) => c.sick) ||
    snapshot.secretFindings.length > 0;

  const everSeenPaths = [...new Set([...base.everSeenPaths, ...paths])].sort(cmp);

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
  };
  return { world, events: [] };
}
