// Test runner: detects Vitest and runs it, writing the JSON report atomically.
// Requirements 22.1, 22.5, 22.8, 22.9, 22.11.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TEST_RESULTS_FILE } from "../scanner/test-results";
import { ensureHauntedDir } from "../haunted-dir";

export const RUN_TIMEOUT_MS = 120_000;

const HAUNTED_DIR = ".haunted";
const CONFIG_FILE = /^vitest\.(config|workspace|projects)\.[cm]?[jt]s$/;

export type RunOutcome =
  | { ok: true; reportPath: string }
  | { ok: false; reason: "not-vitest" | "timeout" | "crash" | "aborted"; detail?: string };

/** True when `vitest` is a dependency or a Vitest config file exists (req 22.1). */
export async function detectVitest(root: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    if (
      (pkg.dependencies && "vitest" in pkg.dependencies) ||
      (pkg.devDependencies && "vitest" in pkg.devDependencies)
    ) {
      return true;
    }
  } catch {
    // missing or invalid package.json: fall through to config files
  }
  try {
    return (await readdir(root)).some((f) => CONFIG_FILE.test(f));
  } catch {
    return false;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await readFile(p);
    return true;
  } catch {
    return false;
  }
}

/** Command and leading args to launch Vitest without a shell. */
async function vitestCommand(root: string): Promise<{ cmd: string; args: string[] }> {
  const entry = join(root, "node_modules", "vitest", "vitest.mjs");
  if (await exists(entry)) return { cmd: process.execPath, args: [entry] };
  return { cmd: "npx", args: ["--no-install", "vitest"] };
}

function killTree(pid: number | undefined, kill: (sig: NodeJS.Signals) => void): void {
  if (pid !== undefined && process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {
      // fall back to the direct child
    }
  }
  try {
    kill("SIGKILL");
  } catch {
    // already gone
  }
}

export interface RunOptions {
  timeoutMs?: number;
  /** Aborting kills the child process and discards its output. */
  signal?: AbortSignal;
  /** Override the command (tests only). Receives the temp report path. */
  command?: (tmpReport: string) => { cmd: string; args: string[] };
}

/**
 * Runs Vitest once. Writes the report to a temp file in `.haunted` and renames it
 * to `.haunted/test-results.json` only after a clean finish. On timeout or crash the
 * output is discarded and the previous report stays untouched. Never throws.
 */
export async function runTests(root: string, options: RunOptions = {}): Promise<RunOutcome> {
  const absRoot = resolve(root);
  if (!options.command && !(await detectVitest(absRoot))) {
    return { ok: false, reason: "not-vitest" };
  }
  const dir = join(absRoot, HAUNTED_DIR);
  const tmp = join(dir, `test-results.${randomBytes(6).toString("hex")}.tmp`);
  const finalPath = resolve(absRoot, TEST_RESULTS_FILE);
  const timeoutMs = options.timeoutMs ?? RUN_TIMEOUT_MS;

  const discard = () => rm(tmp, { force: true }).catch(() => undefined);

  try {
    await ensureHauntedDir(absRoot);
    const { cmd, args } = options.command
      ? options.command(tmp)
      : await (async () => {
          const c = await vitestCommand(absRoot);
          return {
            cmd: c.cmd,
            args: [...c.args, "run", "--reporter=json", `--outputFile=${tmp}`],
          };
        })();

    const exit = await new Promise<
      { kind: "exit"; code: number | null } | { kind: "timeout" } | { kind: "aborted" } | { kind: "error"; detail: string }
    >((done) => {
      let settled = false;
      const finish = (r: Parameters<typeof done>[0]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        done(r);
      };
      const child = spawn(cmd, args, {
        cwd: absRoot,
        shell: false,
        stdio: "ignore",
        detached: process.platform !== "win32",
        env: { ...process.env, CI: "1" },
      });
      const timer = setTimeout(() => {
        killTree(child.pid, (s) => child.kill(s));
        finish({ kind: "timeout" });
      }, timeoutMs);
      const onAbort = () => {
        killTree(child.pid, (s) => child.kill(s));
        finish({ kind: "aborted" });
      };
      if (options.signal?.aborted) onAbort();
      else options.signal?.addEventListener("abort", onAbort);
      child.on("error", (e) => finish({ kind: "error", detail: e.message }));
      child.on("close", (code) => finish({ kind: "exit", code }));
    });

    if (exit.kind === "aborted") {
      await discard();
      return { ok: false, reason: "aborted" };
    }
    if (exit.kind === "timeout") {
      await discard();
      return { ok: false, reason: "timeout" };
    }
    if (exit.kind === "error") {
      await discard();
      return { ok: false, reason: "crash", detail: exit.detail };
    }
    // Vitest exits 0 (all pass) or 1 (some tests failed); both write a report.
    if (exit.code !== 0 && exit.code !== 1) {
      await discard();
      return { ok: false, reason: "crash", detail: `exit code ${String(exit.code)}` };
    }
    try {
      JSON.parse(await readFile(tmp, "utf8"));
    } catch {
      await discard();
      return { ok: false, reason: "crash", detail: "missing or invalid report" };
    }
    await rename(tmp, finalPath);
    return { ok: true, reportPath: finalPath };
  } catch (e) {
    await discard();
    return { ok: false, reason: "crash", detail: e instanceof Error ? e.message : String(e) };
  }
}
