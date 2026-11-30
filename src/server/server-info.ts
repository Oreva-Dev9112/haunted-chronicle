/**
 * `.haunted/server.json` discovery and the one-server-per-project protocol (req 1.6, 23.1-23.4, 23.8).
 *
 * Startup order (design, "Server entry and one-server protocol"):
 *   1. exclusive `wx` create of server.json with `port: null` (the lock; the create decides the winner),
 *   2. the winner scans and binds HTTP,
 *   3. the winner rewrites the file atomically (temp file + rename) with the real port.
 * A starter that loses the create reads the file. A live server (pid alive and `GET /__haunted_ping`
 * answers with this projectRoot) is reused. A starting server (pid alive, `port: null`) is waited for.
 * A stale file (dead pid, no ping answer, other project) is removed and the create is retried.
 *
 * Liveness checks (process table, HTTP ping, clock, sleep) are injectable through `ServerInfoDeps`.
 * The token is never written here (design, "Finish authentication").
 */
import { readFileSync, realpathSync, unlinkSync } from "node:fs";
import { open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { ensureHauntedDir } from "./haunted-dir";
import { join, resolve } from "node:path";
import {
  APP_ID,
  PING_PATH,
  SERVER_INFO_FILE,
  isPingReply,
  parseServerInfo,
  parseServerInfoText,
  pingMatches,
  villageUrl,
  type PingReply,
  type ServerInfo,
} from "@core/server-info";

// The pure contract lives in `src/core/server-info.ts`, shared with the MCP client.
export { APP_ID, PING_PATH, SERVER_INFO_FILE, parseServerInfo, villageUrl };
export type { PingReply, ServerInfo };

/** Ping timeout per attempt (design: 500 ms). */
export const PING_TIMEOUT_MS = 500;
/** How long a loser waits for a starting server to publish its port (design: 10 s). */
export const DEFAULT_WAIT_MS = 10_000;
export const DEFAULT_POLL_MS = 200;
/** A `port: null` file older than this is stale even if its pid is alive (pid reuse after a crash). */
export const STARTING_STALE_MS = 60_000;
/** An unparsable file younger than this may be a winner mid-write; older ones are stale. */
export const INVALID_GRACE_MS = 2_000;
const MAX_REPLACEMENTS = 5;

export interface ServerInfoDeps {
  /** This process's pid, written into the file it claims. */
  pid: number;
  /** Process-table check. Default: `process.kill(pid, 0)`, with EPERM counted as alive. */
  isProcessAlive(pid: number): boolean;
  /** `GET /__haunted_ping` on 127.0.0.1:port. Resolves `null` on any failure or timeout. */
  ping(port: number, timeoutMs: number): Promise<PingReply | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type ServerStatus =
  | { status: "missing" }
  | { status: "live"; info: ServerInfo & { port: number }; raw: string }
  | { status: "starting"; info?: ServerInfo; raw: string }
  | { status: "stale"; reason: string; raw: string };

export interface ServerClaim {
  readonly info: ServerInfo;
  /** Atomically rewrites server.json with the bound port. Throws if the file no longer belongs to us. */
  publishPort(port: number): Promise<void>;
  /** Removes server.json if it still belongs to this claim. Safe to call more than once. */
  release(): Promise<void>;
  /** Synchronous `release`, for `process.on("exit")`. */
  releaseSync(): void;
}

export type ClaimResult =
  | { kind: "claimed"; claim: ServerClaim }
  | { kind: "live"; info: ServerInfo & { port: number }; url: string };

export class ServerStartingTimeoutError extends Error {
  constructor(readonly pid: number | undefined, waitedMs: number) {
    super(
      `A village server for this project is still starting${pid === undefined ? "" : ` (pid ${pid})`} ` +
        `and did not report its port within ${Math.round(waitedMs / 1000)} s. ` +
        `Try again in a moment, or stop that process if it is stuck.`,
    );
    this.name = "ServerStartingTimeoutError";
  }
}

/** Canonical project root, so `/tmp/x` and `/private/tmp/x` compare equal. */
export function canonicalRoot(projectRoot: string): string {
  const abs = resolve(projectRoot);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function serverInfoPath(projectRoot: string): string {
  return join(projectRoot, SERVER_INFO_FILE);
}

/** Default process-table check. EPERM means the process exists but belongs to someone else. */
export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Default ping: plain `node:http` with `agent: false`, so no keep-alive socket holds the
 * process open after a `start` that only prints an existing URL.
 */
export function httpPing(port: number, timeoutMs: number): Promise<PingReply | null> {
  return new Promise((done) => {
    let settled = false;
    const finish = (v: PingReply | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(v);
    };
    const req = request(
      { host: "127.0.0.1", port, path: PING_PATH, method: "GET", agent: false, headers: { accept: "application/json" } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          finish(null);
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 64 * 1024) req.destroy();
        });
        res.on("end", () => {
          try {
            const parsed: unknown = JSON.parse(body);
            finish(isPingReply(parsed) ? parsed : null);
          } catch {
            finish(null);
          }
        });
        res.on("error", () => finish(null));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(null);
    }, timeoutMs);
    req.on("error", () => finish(null));
    req.end();
  });
}

export const defaultServerInfoDeps: ServerInfoDeps = {
  pid: process.pid,
  isProcessAlive: processIsAlive,
  ping: httpPing,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

function withDefaults(deps: Partial<ServerInfoDeps> | undefined): ServerInfoDeps {
  return { ...defaultServerInfoDeps, ...deps };
}

const answersFor = pingMatches;

/**
 * Reads server.json for `projectRoot` and classifies the recorded server (req 23.2).
 * `live` only when the pid is alive and the port answers the ping as this project's village.
 */
export async function inspectServerInfo(
  projectRoot: string,
  depsIn?: Partial<ServerInfoDeps>,
): Promise<ServerStatus> {
  const deps = withDefaults(depsIn);
  const root = canonicalRoot(projectRoot);
  const file = serverInfoPath(root);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    return { status: "stale", reason: "unreadable", raw: "" };
  }
  const info = parseServerInfoText(raw);
  if (!info) {
    // A winner writes right after its `wx` create; give a fresh, half-written file a moment.
    try {
      const { mtimeMs } = await stat(file);
      if (deps.now() - mtimeMs < INVALID_GRACE_MS) return { status: "starting", raw };
    } catch {
      return { status: "missing" };
    }
    return { status: "stale", reason: "invalid", raw };
  }
  if (info.projectRoot !== root) return { status: "stale", reason: "other project", raw };
  if (!deps.isProcessAlive(info.pid)) return { status: "stale", reason: "dead pid", raw };
  if (info.port === null) {
    if (deps.now() - info.startedAt > STARTING_STALE_MS) return { status: "stale", reason: "never bound", raw };
    return { status: "starting", info, raw };
  }
  // Two attempts, so a briefly busy server is not mistaken for a stale one.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (answersFor(await deps.ping(info.port, PING_TIMEOUT_MS), root)) {
      return { status: "live", info: { ...info, port: info.port }, raw };
    }
  }
  return { status: "stale", reason: "no ping answer", raw };
}

/**
 * Removes the file only if it still holds `expected`, so a starter that judged an old file stale
 * cannot delete a fresh claim another starter made in between. The read-compare-unlink runs
 * synchronously to keep that window as small as possible.
 */
function removeIfUnchanged(file: string, expected: string): void {
  try {
    if (readFileSync(file, "utf8") === expected) unlinkSync(file);
  } catch {
    // Already gone, or unreadable: the next exclusive create decides.
  }
}

async function tryExclusiveCreate(file: string, info: ServerInfo): Promise<boolean> {
  let handle;
  try {
    handle = await open(file, "wx", 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
  try {
    await handle.writeFile(JSON.stringify(info) + "\n", "utf8");
  } catch (err) {
    await handle.close().catch(() => {});
    await unlink(file).catch(() => {});
    throw err;
  }
  await handle.close();
  return true;
}

function ownedBy(raw: string, info: ServerInfo): boolean {
  const current = parseServerInfoText(raw);
  return current !== undefined && current.pid === info.pid && current.startedAt === info.startedAt;
}

function makeClaim(file: string, info: ServerInfo): ServerClaim {
  let current: ServerInfo = info;
  let released = false;
  const owned = (): boolean => {
    try {
      return ownedBy(readFileSync(file, "utf8"), current);
    } catch {
      return false;
    }
  };
  return {
    get info() {
      return current;
    },
    async publishPort(port) {
      if (released || !owned()) {
        throw new Error(`${SERVER_INFO_FILE} no longer belongs to this server (pid ${info.pid}); not publishing port ${port}`);
      }
      const next: ServerInfo = { ...current, port };
      const tmp = `${file}.${info.pid}.${info.startedAt}.tmp`;
      await writeFile(tmp, JSON.stringify(next) + "\n", { encoding: "utf8", mode: 0o600 });
      try {
        await rename(tmp, file);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
      current = next;
    },
    async release() {
      releaseSync();
    },
    releaseSync,
  };
  function releaseSync(): void {
    if (released) return;
    released = true;
    if (!owned()) return;
    try {
      unlinkSync(file);
    } catch {
      // Already removed.
    }
  }
}

export interface ClaimOptions {
  deps?: Partial<ServerInfoDeps>;
  /** How long to wait for a starting server's port before giving up. */
  waitMs?: number;
  pollMs?: number;
}

/**
 * Takes the server.json lock for `projectRoot`, or finds the live server that already holds it
 * (req 1.6, 23.2-23.4, 23.8). Exactly one concurrent caller gets `claimed`; the others get `live`
 * once the winner has published its port, or `ServerStartingTimeoutError` after `waitMs`.
 */
export async function claimServerInfo(projectRoot: string, options: ClaimOptions = {}): Promise<ClaimResult> {
  const deps = withDefaults(options.deps);
  const waitMs = options.waitMs ?? DEFAULT_WAIT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const root = canonicalRoot(projectRoot);
  const file = serverInfoPath(root);
  await ensureHauntedDir(root);
  const startMs = deps.now();
  let replacements = 0;
  let lastStartingPid: number | undefined;
  for (;;) {
    const info: ServerInfo = { app: APP_ID, pid: deps.pid, port: null, projectRoot: root, startedAt: deps.now() };
    if (await tryExclusiveCreate(file, info)) return { kind: "claimed", claim: makeClaim(file, info) };
    const seen = await inspectServerInfo(root, deps);
    if (seen.status === "live") return { kind: "live", info: seen.info, url: villageUrl(seen.info.port) };
    if (seen.status === "missing" || seen.status === "stale") {
      if (++replacements > MAX_REPLACEMENTS) {
        throw new Error(`Could not take ${SERVER_INFO_FILE}: it keeps changing while starting`);
      }
      if (seen.status === "stale") removeIfUnchanged(file, seen.raw);
      continue;
    }
    lastStartingPid = seen.info?.pid ?? lastStartingPid;
    if (deps.now() - startMs >= waitMs) throw new ServerStartingTimeoutError(lastStartingPid, waitMs);
    await deps.sleep(pollMs);
  }
}
