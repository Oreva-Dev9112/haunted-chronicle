import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reduceChronicle } from "@core/chronicle";
import { applyFinishDeclaration } from "@core/finished";
import { sameStory, seedWorld, storyOf } from "@core/persisted";
import { applyPromptSignal, applyWorkSignal, deriveWorldState, type DeriveResult } from "@core/world";
import type { Snapshot, WorldState } from "@core/types";
import { FileFacts } from "./file-facts";
import { startHttp, type RunningHttp, type VillageHub } from "./http";
import { claimServerInfo, villageUrl, type ClaimOptions, type ServerClaim } from "./server-info";
import { watchProject, type ProjectWatcher } from "./scanner/watch";
import { loadStory, storySaver } from "./story-store";
import {
  initialSchedulerState,
  reduceScheduler,
  startupEvent,
  type SchedulerEvent,
  type SchedulerState,
} from "./test-runner/scheduler";
import { detectVitest, runTests } from "./test-runner/runner";

/** How often the scheduler is ticked so due runs start, and quiet Chronicle groups close. */
export const SCHEDULER_TICK_MS = 250;

export interface StartOptions {
  projectRoot?: string;
  /** Preferred port; the next free one is used when busy. 0 = any free port. */
  port?: number;
  /** Fail with EADDRINUSE instead of moving to the next port (used for an explicit `--port`). */
  strictPort?: boolean;
  /** Open the URL in the default browser. */
  open?: boolean;
  webRoot?: string;
  /** Receives the village URL. Defaults to stdout. */
  log?: (line: string) => void;
  /** Liveness checks and timing for `.haunted/server.json` discovery (injectable for tests). */
  serverInfo?: ClaimOptions;
  /** Ignore `.haunted/state.json` and start cozy with an empty Chronicle (req 8.9). */
  fresh?: boolean;
  /** Receives diagnostics such as an ignored state file. Defaults to stderr. */
  note?: (line: string) => void;
}

export interface RunningVillage {
  kind: "started";
  url: string;
  port: number;
  /** Stops the server and removes `.haunted/server.json` if it still belongs to this process (req 23.1). */
  close(): Promise<void>;
}

/** A live village server for this project already existed; nothing was started (req 1.6, 23.3). */
export interface ExistingVillage {
  kind: "existing";
  url: string;
  port: number;
  pid: number;
  /** No-op: this process does not own the existing server. */
  close(): Promise<void>;
}

export type VillageHandle = RunningVillage | ExistingVillage;

export const DEFAULT_PORT = 4173;

function findWebRoot(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [join(here, "..", "web"), join(here, "web")]) {
    if (existsSync(join(candidate, "index.html"))) return candidate;
  }
  return undefined;
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Opening a browser is a convenience only.
  }
}

/**
 * Starts the village server for a project, or reports the live one (req 1.6, 23.2-23.4, 23.8).
 * The `.haunted/server.json` lock is taken before scanning, so a second starter never scans or binds.
 */
export async function startVillage(options: StartOptions = {}): Promise<VillageHandle> {
  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const log = options.log ?? ((line: string) => console.log(line));

  const claimed = await claimServerInfo(projectRoot, options.serverInfo);
  if (claimed.kind === "live") {
    log(`Haunted Chronicle is already running for this project: ${claimed.url}`);
    if (options.open) openBrowser(claimed.url);
    return { kind: "existing", url: claimed.url, port: claimed.info.port, pid: claimed.info.pid, close: async () => {} };
  }
  const { claim } = claimed;
  // Last-resort cleanup if the process exits without close() (e.g. process.exit elsewhere).
  const onExit = (): void => claim.releaseSync();
  process.once("exit", onExit);
  try {
    const village = await bootVillage(projectRoot, claim, options, log);
    return {
      ...village,
      async close() {
        try {
          await village.close();
        } finally {
          await claim.release();
          process.off("exit", onExit);
        }
      },
    };
  } catch (err) {
    await claim.release();
    process.off("exit", onExit);
    throw err;
  }
}

async function bootVillage(
  projectRoot: string,
  claim: ServerClaim,
  options: StartOptions,
  log: (line: string) => void,
): Promise<RunningVillage> {
  const clock = (): { nowMs: number } => ({ nowMs: Date.now() });
  const note = options.note ?? ((line: string) => process.stderr.write(line + "\n"));

  // Saved story and tombstones (req 8.9, 24.5): restored unless --fresh; seeds the first derivation
  // only. `sameStory` compares tombstones, so a delete or re-create alone schedules a save.
  const root = claim.info.projectRoot;
  const restored = options.fresh ? null : await loadStory(root, note);
  const seed = restored ? seedWorld(restored) : undefined;

  let world: WorldState | null = null;
  let snapshot: Snapshot | null = null;
  let projectName = "";
  const listeners = new Set<(w: WorldState) => void>();
  // Size and first-seen time of each file, read when a file dies (task 23.25). First-seen times are saved with the story.
  const facts = new FileFacts(restored?.fileFirstSeen);
  let factsDirty = false;
  let firstScan = true;
  const saver = storySaver(root, () => storyOf(world!, root, Date.now(), facts.firstSeenRecord()), note);
  const publish = (w: WorldState): void => {
    const prev = world ?? seed;
    world = w;
    if (prev === undefined || factsDirty || !sameStory(prev, w)) saver.schedule();
    factsDirty = false;
    for (const l of [...listeners]) l(w);
  };
  /** Runs the Chronicler on a derivation's events with the same clock reading (req 14.1, 15.9). */
  const withChronicle = (result: DeriveResult, ctx: { nowMs: number }): WorldState =>
    reduceChronicle(result.world, result.events, ctx);

  // Test scheduling (req 22). The Scanner picks up the report the runner writes.
  let sched: SchedulerState = initialSchedulerState;
  let stopped = false;
  const abort = new AbortController();
  let runPromise: Promise<void> | undefined;
  let watcher: ProjectWatcher | undefined;

  const feed = (event: SchedulerEvent): void => {
    if (stopped) return;
    const prev = sched;
    sched = reduceScheduler(sched, event, Date.now());
    if (prev.kind !== "running" && prev.kind !== "runningWithFollowUp" && sched.kind === "running") {
      runPromise = (async () => {
        try {
          if (await detectVitest(projectRoot)) {
            const outcome = await runTests(projectRoot, { signal: abort.signal });
            // Do not rely solely on a filesystem event from the atomic rename. Some watcher/backend
            // combinations coalesce that event, which can leave the Village showing the prior run.
            if (outcome.ok) await watcher?.refresh();
          }
        } catch {
          // runTests never throws; guard anyway so the scheduler cannot wedge
        }
        feed({ type: "run_completed" });
      })();
    }
  };

  watcher = await watchProject(
    projectRoot,
    (next) => {
      projectName = next.projectName;
      const ctx = clock();
      const deathFacts = facts.deathFacts(snapshot, next);
      const derived = withChronicle(deriveWorldState(next, world, ctx, world === null ? seed : undefined, deathFacts), ctx);
      if (facts.prune(next)) factsDirty = true;
      snapshot = next;
      publish(derived);
    },
    (path) => feed({ type: "file_changed", path }),
    // The first change to a tracked File_Node after start curses the village once (req 8.1, 8.4).
    (paths) => {
      if (world === null || world.phase === "cursed") return;
      const ctx = clock();
      const result = applyWorkSignal(world, paths[0]!, ctx);
      if (result.events.length > 0) publish(withChronicle(result, ctx));
    },
    (scanned, stats) => {
      if (facts.observe(scanned, stats, Date.now(), firstScan)) factsDirty = true;
      firstScan = false;
    },
  );


  // One timer drives the scheduler and closes quiet Chronicle groups (req 14.7). The reducer
  // returns the same world when nothing closed, so identical worlds are not streamed.
  const tick = setInterval(() => {
    feed({ type: "clock_tick" });
    if (stopped || world === null) return;
    const next = reduceChronicle(world, [], clock());
    if (next !== world) publish(next);
  }, SCHEDULER_TICK_MS);
  tick.unref();
  feed(startupEvent);

  const hub: VillageHub = {
    projectRoot: claim.info.projectRoot,
    get projectName() {
      return projectName;
    },
    getWorld: () => world!,
    getSnapshot: () => snapshot!,
    promptSignal() {
      const ctx = clock();
      const result = applyPromptSignal(world!, ctx);
      if (result.events.length === 0) return result.world.phase;
      const next = withChronicle(result, ctx);
      publish(next);
      return next.phase;
    },
    declareFinished() {
      const ctx = clock();
      const result = applyFinishDeclaration(world!, snapshot!, ctx);
      if (result.events.length === 0) return result.world;
      const next = withChronicle(result, ctx);
      publish(next);
      return next;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  let http: RunningHttp | undefined;
  try {
    http = await startHttp({ hub, webRoot: options.webRoot ?? findWebRoot(), port: options.port ?? DEFAULT_PORT,
      strictPort: options.strictPort ?? false,
    });
    // Step 3 of the one-server protocol: publish the real port atomically (req 23.1).
    await claim.publishPort(http.port);
  } catch (err) {
    stopped = true;
    clearInterval(tick);
    abort.abort();
    await watcher.close();
    await runPromise;
    await http?.close();
    throw err;
  }
  const running = http;
  const url = villageUrl(running.port);
  log(`Haunted Chronicle: ${url}`);
  if (options.open) openBrowser(url);

  return {
    kind: "started",
    url,
    port: running.port,
    async close() {
      stopped = true;
      clearInterval(tick);
      abort.abort();
      await watcher.close();
      await runPromise;
      await running.close();
      await saver.flush();
    },
  };
}
