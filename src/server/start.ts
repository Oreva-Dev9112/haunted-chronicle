import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import type { WorldState } from "@core/types";
import { startHttp, type VillageHub } from "./http";
import { watchProject } from "./scanner/watch";
import {
  initialSchedulerState,
  reduceScheduler,
  startupEvent,
  type SchedulerEvent,
  type SchedulerState,
} from "./test-runner/scheduler";
import { detectVitest, runTests } from "./test-runner/runner";

/** How often the scheduler is ticked so due runs start. */
export const SCHEDULER_TICK_MS = 250;

export interface StartOptions {
  projectRoot?: string;
  /** Preferred port; the next free one is used when busy. 0 = any free port. */
  port?: number;
  /** Open the URL in the default browser. */
  open?: boolean;
  webRoot?: string;
  /** Receives the village URL. Defaults to stdout. */
  log?: (line: string) => void;
}

export interface RunningVillage {
  url: string;
  port: number;
  close(): Promise<void>;
}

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

export async function startVillage(options: StartOptions = {}): Promise<RunningVillage> {
  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const log = options.log ?? ((line: string) => console.log(line));
  const clock = (): { nowMs: number } => ({ nowMs: Date.now() });

  let world: WorldState | null = null;
  let projectName = "";
  const listeners = new Set<(w: WorldState) => void>();
  const publish = (w: WorldState): void => {
    world = w;
    for (const l of [...listeners]) l(w);
  };

  // Test scheduling (req 22). The Scanner picks up the report the runner writes.
  let sched: SchedulerState = initialSchedulerState;
  let stopped = false;
  const abort = new AbortController();
  let runPromise: Promise<void> | undefined;

  const feed = (event: SchedulerEvent): void => {
    if (stopped) return;
    const prev = sched;
    sched = reduceScheduler(sched, event, Date.now());
    if (prev.kind !== "running" && prev.kind !== "runningWithFollowUp" && sched.kind === "running") {
      runPromise = (async () => {
        try {
          if (await detectVitest(projectRoot)) await runTests(projectRoot, { signal: abort.signal });
        } catch {
          // runTests never throws; guard anyway so the scheduler cannot wedge
        }
        feed({ type: "run_completed" });
      })();
    }
  };

  const watcher = await watchProject(
    projectRoot,
    (snapshot) => {
      projectName = snapshot.projectName;
      publish(deriveWorldState(snapshot, world, clock()).world);
    },
    (path) => feed({ type: "file_changed", path }),
  );

  const tick = setInterval(() => feed({ type: "clock_tick" }), SCHEDULER_TICK_MS);
  tick.unref();
  feed(startupEvent);

  const hub: VillageHub = {
    get projectName() {
      return projectName;
    },
    getWorld: () => world!,
    promptSignal() {
      const result = applyPromptSignal(world!, clock());
      if (result.world !== world) publish(result.world);
      return result.world.phase;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  let http;
  try {
    http = await startHttp({ hub, webRoot: options.webRoot ?? findWebRoot(), port: options.port ?? DEFAULT_PORT });
  } catch (err) {
    stopped = true;
    clearInterval(tick);
    abort.abort();
    await watcher.close();
    throw err;
  }
  const url = `http://127.0.0.1:${http.port}/`;
  log(`Haunted Chronicle: ${url}`);
  if (options.open) openBrowser(url);

  return {
    url,
    port: http.port,
    async close() {
      stopped = true;
      clearInterval(tick);
      abort.abort();
      await watcher.close();
      await runPromise;
      await http.close();
    },
  };
}
