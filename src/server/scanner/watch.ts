import { readFile } from "node:fs/promises";
import { basename, relative, resolve, sep } from "node:path";
import chokidar from "chokidar";
import { printSnapshot } from "@core/snapshot";
import type { Snapshot } from "@core/types";
import { trackedChanges } from "@core/world";
import { buildImportEdges, loadAliasConfig } from "./imports";
import { scanSecrets } from "./secrets";
import { extractTasks } from "./tasks";
import { readTestResults, TEST_RESULTS_FILE } from "./test-results";
import { isAlwaysExcluded, walkProject } from "./walk";

/** Quiet period after the last change before rescanning. Keeps publishing well under 1 s. */
export const DEBOUNCE_MS = 150;

/** Builds a full Snapshot of the project at `root`. Output does not depend on listing order. */
export async function scanProject(root: string): Promise<Snapshot> {
  const absRoot = resolve(root);
  const { files, omittedFileCount } = await walkProject(absRoot);
  const paths = files.map((f) => f.path);
  const readText = async (p: string): Promise<string | undefined> => {
    try {
      return await readFile(resolve(absRoot, p), "utf8");
    } catch {
      return undefined;
    }
  };
  const [importEdges, tasks, secretFindings, testFailures] = await Promise.all([
    loadAliasConfig(readText).then((aliases) => buildImportEdges(paths, readText, aliases)),
    extractTasks(absRoot),
    scanSecrets(absRoot, paths),
    readTestResults(absRoot, paths),
  ]);
  return {
    projectName: basename(absRoot),
    files,
    omittedFileCount,
    importEdges,
    tasks,
    testFailures,
    secretFindings,
  };
}

export interface ProjectWatcher {
  /** Force a rescan. The test runner uses this after atomically replacing its report. */
  refresh(): Promise<void>;
  close(): Promise<void>;
}

function toPosix(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

/**
 * Publishes the current Snapshot, then a new one after every change to a project file,
 * a `tasks.md`, or the test report. Resolves once the initial Snapshot is published.
 * Consecutive identical Snapshots are not re-published.
 */
export async function watchProject(
  root: string,
  onSnapshot: (snapshot: Snapshot) => void,
  /** Called with the project-relative POSIX path of every raw file system event. */
  onChange?: (path: string) => void,
  /**
   * Called after a rescan (and after `onSnapshot`, if it published) with the raw event paths
   * since the previous scan that name a File_Node of the previous or new Snapshot (req 8.1).
   * Never called for the initial scan, the Tool's own outputs, or ignored paths.
   */
  onTrackedChange?: (paths: string[]) => void,
): Promise<ProjectWatcher> {
  const absRoot = resolve(root);
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scanning = false;
  let dirty = false;
  let last: string | undefined;
  let lastSnapshot: Snapshot | null = null;
  let pending: string[] = [];

  async function publish(): Promise<void> {
    if (scanning) {
      dirty = true;
      return;
    }
    scanning = true;
    try {
      do {
        dirty = false;
        const changed = pending;
        pending = [];
        let snapshot: Snapshot;
        try {
          snapshot = await scanProject(absRoot);
        } catch {
          pending = [...changed, ...pending];
          continue;
        }
        if (closed) return;
        const before = lastSnapshot;
        lastSnapshot = snapshot;
        const key = printSnapshot(snapshot);
        if (key !== last) {
          last = key;
          onSnapshot(snapshot);
        }
        const tracked = before === null ? [] : trackedChanges(changed, before, snapshot);
        if (tracked.length > 0) onTrackedChange?.(tracked);
      } while (dirty && !closed);
    } finally {
      scanning = false;
    }
  }

  function schedule(): void {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void publish();
    }, DEBOUNCE_MS);
  }

  const watcher = chokidar.watch(absRoot, {
    ignoreInitial: true,
    ignored: (p: string) => {
      const rel = toPosix(relative(absRoot, p));
      if (rel === "" || rel.startsWith("..")) return false;
      if (rel === ".haunted" || rel === TEST_RESULTS_FILE) return false;
      return isAlwaysExcluded(rel);
    },
  });
  watcher.on("all", (_event: string, path: string) => {
    const rel = toPosix(relative(absRoot, path));
    if (lastSnapshot !== null) pending.push(rel);
    onChange?.(rel);
    schedule();
  });
  watcher.on("error", () => {});
  await new Promise<void>((done) => watcher.once("ready", () => done()));

  await publish();

  return {
    refresh: publish,
    async close() {
      closed = true;
      if (timer) clearTimeout(timer);
      await watcher.close();
    },
  };
}
