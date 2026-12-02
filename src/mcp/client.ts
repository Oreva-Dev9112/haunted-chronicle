/**
 * Thin HTTP client of the village server (design, "MCP_Server: a thin client").
 *
 * The MCP process never scans, watches, runs tests, or computes a World_State. Its only inputs are
 * `.haunted/server.json` and the village server's HTTP replies. When no live server exists, it
 * spawns `haunted-chronicle start --no-open` as a detached child that outlives the MCP process,
 * then follows `server.json` to whichever server won the exclusive create (req 16.11, 23.2-23.5).
 *
 * Every log line goes to stderr; stdout belongs to the MCP protocol (req 23.6).
 */
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFinishStatus, parseStateResponse, type FinishStatusResponse, type StateResponse } from "@core/api";
import {
  PING_PATH,
  SERVER_INFO_FILE,
  isPingReply,
  parseServerInfoText,
  pingMatches,
  villageUrl,
  type PingReply,
} from "@core/server-info";

export const PING_TIMEOUT_MS = 500;
export const POLL_MS = 200;
export const START_WAIT_MS = 10_000;
export const STATE_TIMEOUT_MS = 3_000;
/** Bound on the cosmetic `POST /api/focus` (task 23.24). */
export const FOCUS_TIMEOUT_MS = 500;
/** Upper bound on an `/api/state` body; a larger reply is treated as malformed. */
export const MAX_STATE_BYTES = 64 * 1024 * 1024;

/** Upper bound on an `/api/finish-status` body (it is a two-field object). */
export const MAX_FINISH_STATUS_BYTES = 4 * 1024;

export class VillageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VillageError";
  }
}

export interface ClientDeps {
  isProcessAlive(pid: number): boolean;
  /** Starts the village server for `projectRoot`; `onExit` reports an early exit of the child. */
  spawnServer(projectRoot: string, onExit: (code: number | null) => void): void;
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
  log(line: string): void;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Absolute path of the built `dist/cli.js`. The bundled client may sit in `dist/` or a
 * subfolder chunk, and the MCP process itself is normally `node <abs>/dist/cli.js mcp`.
 */
export function resolveCliPath(): string {
  const candidates: string[] = [];
  const argv1 = process.argv[1];
  if (argv1 && basename(argv1) === "cli.js") candidates.push(resolve(argv1));
  candidates.push(fileURLToPath(new URL("./cli.js", import.meta.url)));
  candidates.push(fileURLToPath(new URL("../cli.js", import.meta.url)));
  candidates.push(fileURLToPath(new URL("../../dist/cli.js", import.meta.url)));
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new VillageError(`Could not find dist/cli.js to start the village server (looked in ${candidates.join(", ")})`);
  return found;
}

function spawnDetached(projectRoot: string, onExit: (code: number | null) => void): void {
  const child = spawn(process.execPath, [resolveCliPath(), "start", "--no-open"], {
    detached: true,
    stdio: "ignore",
    cwd: projectRoot,
  });
  child.once("error", (err) => {
    process.stderr.write(`haunted-chronicle mcp: could not spawn the village server: ${err.message}\n`);
    onExit(null);
  });
  child.once("exit", (code) => onExit(code));
  child.unref();
}

export const defaultClientDeps: ClientDeps = {
  isProcessAlive: processIsAlive,
  spawnServer: spawnDetached,
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  log: (line) => process.stderr.write(`haunted-chronicle mcp: ${line}\n`),
};

export function canonicalRoot(projectRoot: string): string {
  const abs = resolve(projectRoot);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

type Found = { kind: "live"; port: number } | { kind: "starting" } | { kind: "absent" };

export class VillageClient {
  readonly projectRoot: string;
  private readonly deps: ClientDeps;
  private inflight: Promise<number> | null = null;
  private lastLoggedPort: number | null = null;

  constructor(projectRoot: string, deps: Partial<ClientDeps> = {}) {
    this.projectRoot = canonicalRoot(projectRoot);
    this.deps = { ...defaultClientDeps, ...deps };
  }

  private async ping(port: number): Promise<PingReply | null> {
    try {
      const res = await this.deps.fetch(`http://127.0.0.1:${port}${PING_PATH}`, {
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
      if (res.status !== 200) return null;
      const body: unknown = await res.json();
      return isPingReply(body) ? body : null;
    } catch {
      return null;
    }
  }

  /** Reads server.json and classifies the recorded server. Never deletes or writes it. */
  private async find(): Promise<Found> {
    let raw: string;
    try {
      raw = await readFile(join(this.projectRoot, SERVER_INFO_FILE), "utf8");
    } catch {
      return { kind: "absent" };
    }
    const info = parseServerInfoText(raw);
    if (!info || info.projectRoot !== this.projectRoot) return { kind: "absent" };
    if (!this.deps.isProcessAlive(info.pid)) return { kind: "absent" };
    if (info.port === null) return { kind: "starting" };
    if (pingMatches(await this.ping(info.port), this.projectRoot)) return { kind: "live", port: info.port };
    return { kind: "absent" };
  }

  /** Port of the live village server, starting one when none is live (req 16.11, 23.3, 23.4). */
  ensureServer(): Promise<number> {
    if (!this.inflight) {
      this.inflight = this.ensureOnce().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async ensureOnce(): Promise<number> {
    let found = await this.find();
    let spawned = false;
    let exitCode: number | null | undefined;
    if (found.kind === "absent") {
      spawned = true;
      // The spawned `start` replaces any stale server.json itself (exclusive create protocol).
      this.deps.spawnServer(this.projectRoot, (code) => {
        exitCode = code;
      });
    }
    const deadline = this.deps.now() + START_WAIT_MS;
    while (found.kind !== "live") {
      // A child that lost the race exits 0 after printing the winner's URL; keep following server.json.
      if (spawned && exitCode !== undefined && exitCode !== 0) {
        const detail = exitCode === null ? "" : ` (exit code ${exitCode})`;
        throw new VillageError(`The Haunted Chronicle village server did not start${detail}.`);
      }
      if (this.deps.now() >= deadline) {
        throw new VillageError(
          `The Haunted Chronicle village server did not start within ${START_WAIT_MS / 1000} s` +
            (exitCode === undefined || exitCode === null ? "." : ` (exit code ${exitCode}).`),
        );
      }
      await this.deps.sleep(POLL_MS);
      found = await this.find();
    }
    if (this.lastLoggedPort !== found.port) {
      this.lastLoggedPort = found.port;
      this.deps.log(`${spawned ? "started the village at" : "connected to the village at"} ${villageUrl(found.port)}`);
    }
    return found.port;
  }

  private async fetchStateFrom(port: number): Promise<StateResponse> {
    let text: string;
    try {
      const res = await this.deps.fetch(`http://127.0.0.1:${port}/api/state`, {
        signal: AbortSignal.timeout(STATE_TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
      if (res.status !== 200) throw new VillageError(`unexpected reply from the village server (HTTP ${res.status})`);
      const length = Number(res.headers.get("content-length") ?? "0");
      if (length > MAX_STATE_BYTES) throw new VillageError("unexpected reply from the village server (reply too large)");
      text = await res.text();
    } catch (err) {
      if (err instanceof VillageError) throw err;
      throw new VillageError(`The Haunted Chronicle village server is not reachable at 127.0.0.1:${port}`);
    }
    if (text.length > MAX_STATE_BYTES) throw new VillageError("unexpected reply from the village server (reply too large)");
    const parsed = parseStateResponse(text);
    if ("error" in parsed) {
      this.deps.log(`malformed /api/state reply: ${parsed.error}`);
      throw new VillageError("unexpected reply from the village server");
    }
    return parsed.response;
  }

  private async fetchFinishStatusFrom(port: number): Promise<FinishStatusResponse> {
    let text: string;
    try {
      const res = await this.deps.fetch(`http://127.0.0.1:${port}/api/finish-status`, {
        method: "GET",
        signal: AbortSignal.timeout(STATE_TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
      if (res.status !== 200) throw new VillageError(`unexpected reply from the village server (HTTP ${res.status})`);
      text = await res.text();
    } catch (err) {
      if (err instanceof VillageError) throw err;
      throw new VillageError(`The Haunted Chronicle village server is not reachable at 127.0.0.1:${port}`);
    }
    if (text.length > MAX_FINISH_STATUS_BYTES) throw new VillageError("unexpected reply from the village server (reply too large)");
    const parsed = parseFinishStatus(text);
    if ("error" in parsed) {
      this.deps.log(`malformed /api/finish-status reply: ${parsed.error}`);
      throw new VillageError("unexpected reply from the village server");
    }
    return parsed.response;
  }

  /**
   * Read-only `GET /api/finish-status` plus the live village URL. Sends no token and never
   * calls `/api/finish`. Nothing is cached.
   */
  async getFinishStatus(): Promise<FinishStatusResponse & { url: string }> {
    const port = await this.ensureServer();
    try {
      return { ...(await this.fetchFinishStatusFrom(port)), url: villageUrl(port) };
    } catch (err) {
      if (!(err instanceof VillageError) || !err.message.includes("not reachable")) throw err;
      this.deps.log(err.message);
      const retryPort = await this.ensureServer();
      return { ...(await this.fetchFinishStatusFrom(retryPort)), url: villageUrl(retryPort) };
    }
  }

  /**
   * The live server's current Snapshot and World_State (req 23.7). On a connection failure the
   * server is ensured once more; after that the error is reported. Nothing is cached.
   */
  async getState(): Promise<StateResponse> {
    const port = await this.ensureServer();
    try {
      return await this.fetchStateFrom(port);
    } catch (err) {
      if (!(err instanceof VillageError) || !err.message.includes("not reachable")) throw err;
      this.deps.log(err.message);
      const retryPort = await this.ensureServer();
      return this.fetchStateFrom(retryPort);
    }
  }
  /**
   * Cosmetic: asks the village server to spotlight `path` with the Chronicler orb (`POST /api/focus`). The client is not a
   * browser, so it sets the same-origin `Origin` header itself. Never sends the finish token. Bounded by FOCUS_TIMEOUT_MS;
   * a failure is logged to stderr and never thrown. Returns whether the server accepted it (204).
   */
  async postFocus(path: string): Promise<boolean> {
    try {
      const port = await this.ensureServer();
      const res = await this.deps.fetch(`http://127.0.0.1:${port}/api/focus`, {
        method: "POST",
        signal: AbortSignal.timeout(FOCUS_TIMEOUT_MS),
        headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" },
        body: JSON.stringify({ path }),
      });
      if (res.status !== 204) {
        this.deps.log(`focus request was not accepted (HTTP ${res.status})`);
        return false;
      }
      return true;
    } catch (err) {
      this.deps.log(`focus request failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
