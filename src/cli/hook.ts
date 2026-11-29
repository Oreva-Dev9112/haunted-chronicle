/**
 * `haunted-chronicle hook`: the command behind the Kiro Prompt Submit hook (req 8.1-8.3).
 *
 * Steps (design, "Hook"): drain stdin, read `<cwd>/.haunted/server.json`, skip a stale pid,
 * `POST /api/prompt-signal` with a 500 ms timeout. Every outcome exits 0 and nothing is written
 * to stdout or stderr, so the hook never alters or blocks the prompt.
 *
 * The server.json shape check is a small pure function here rather than an import of
 * `src/server/server-info.ts`, because `src/cli` may not import server modules other than the
 * `server/start` entry point. The hook needs only `port` and `pid`, and must accept any file the
 * server writes, so a minimal check is enough.
 */
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';

export const PROMPT_SIGNAL_PATH = '/api/prompt-signal';
/** Hard timeout for the POST (design: 500 ms). */
export const POST_TIMEOUT_MS = 500;
/** Upper bound on waiting for stdin to end; Kiro's JSON context is small and arrives at once. */
export const STDIN_DRAIN_MS = 200;
/** Last-resort exit, well under the 2 s limit of req 8.3. */
export const HARD_EXIT_MS = 900;

export interface HookTarget {
  port: number;
  pid?: number;
}

/** Extracts the port (and pid, if any) from server.json text. `undefined` means: do nothing. */
export function parseHookTarget(raw: string): HookTarget | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { port, pid } = value as Record<string, unknown>;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) return { port, pid };
  return { port };
}

/** False only when the process table says the pid does not exist (ESRCH). */
function pidMayBeAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Reads and discards stdin until it ends or `maxMs` passes. Never rejects. */
function drainStdin(maxMs: number): Promise<void> {
  const stdin = process.stdin;
  if (stdin.isTTY) return Promise.resolve();
  return new Promise((done) => {
    const finish = (): void => {
      clearTimeout(timer);
      stdin.off('data', ignore);
      stdin.off('end', finish);
      stdin.off('error', finish);
      stdin.pause();
      done();
    };
    const ignore = (): void => {};
    const timer = setTimeout(finish, maxMs);
    stdin.on('data', ignore);
    stdin.once('end', finish);
    stdin.once('error', finish);
    stdin.resume();
  });
}

/** POSTs the prompt signal. Resolves on any outcome, at the latest after `timeoutMs`. */
function postPromptSignal(port: number, timeoutMs: number): Promise<void> {
  return new Promise((done) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      done();
    };
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: PROMPT_SIGNAL_PATH,
        method: 'POST',
        agent: false,
        headers: { 'content-length': '0' },
      },
      (res) => {
        res.resume();
        res.once('end', finish);
        res.once('error', finish);
      },
    );
    const timer = setTimeout(finish, timeoutMs);
    req.once('error', finish);
    req.end();
  });
}

async function sendSignal(): Promise<void> {
  await drainStdin(STDIN_DRAIN_MS);
  let raw: string;
  try {
    raw = await readFile(join(process.cwd(), '.haunted', 'server.json'), 'utf8');
  } catch {
    return;
  }
  const target = parseHookTarget(raw);
  if (!target) return;
  if (target.pid !== undefined && !pidMayBeAlive(target.pid)) return;
  await postPromptSignal(target.port, POST_TIMEOUT_MS);
}

export async function run(_args: string[]): Promise<void> {
  // Safety net: whatever happens, the process is gone well within 1 s.
  setTimeout(() => process.exit(0), HARD_EXIT_MS).unref();
  try {
    await sendSignal();
  } catch {
    // Silent by design (req 8.2).
  } finally {
    process.exit(0);
  }
}
