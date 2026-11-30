/**
 * `haunted-chronicle record --out <path> [--duration <seconds>]` (req 19.9).
 *
 * Connects to the live village server of the current project (found through
 * `.haunted/server.json` and confirmed with `GET /__haunted_ping`), takes `GET /api/state` as the
 * first frame, then follows `GET /api/events`. The SSE `world` message carries only the World_State,
 * so each message triggers a fresh `GET /api/state` (coalesced: at most one request in flight plus
 * one queued). Frames are built by the pure functions in `record-frames.ts`.
 *
 * The file is written atomically (temp file + rename) every few seconds and on stop (SIGINT,
 * SIGTERM, `--duration`, or the stream ending), always in the version 2 format (keyframes plus
 * diffs): `auto` would also print the full version 1 text, tens of MB for a long session, on every
 * flush just to compare sizes. Progress goes to stderr only. The CLI never holds
 * the finish token, and `/api/state` contains none, so it cannot end up in the Recording.
 */
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseStateResponse, type StateResponse } from '@core/api';
import { printRecording } from '@core/recording';
import { PING_PATH, SERVER_INFO_FILE, isPingReply, parseServerInfoText, pingMatches } from '@core/server-info';
import { parseRecordArgs, USAGE } from './args.js';
import { addState, splitSse, startRecorder, toRecording, type FrameRecorder } from './record-frames.js';

export const PING_TIMEOUT_MS = 500;
export const STATE_TIMEOUT_MS = 3_000;
export const FLUSH_MS = 5_000;

const log = (line: string): void => {
  process.stderr.write(`haunted-chronicle record: ${line}\n`);
};

/** Port of the live village server for `projectRoot`, or an error message. */
async function findLivePort(projectRoot: string): Promise<{ port: number } | { error: string }> {
  const hint = 'Start it with `haunted-chronicle start` in this project, then run record again.';
  let raw: string;
  try {
    raw = await readFile(join(projectRoot, SERVER_INFO_FILE), 'utf8');
  } catch {
    return { error: `No village server is running for ${projectRoot} (no ${SERVER_INFO_FILE}). ${hint}` };
  }
  const info = parseServerInfoText(raw);
  if (!info || info.port === null) {
    return { error: `No live village server for ${projectRoot} (${SERVER_INFO_FILE} has no usable port). ${hint}` };
  }
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}${PING_PATH}`, { signal: AbortSignal.timeout(PING_TIMEOUT_MS) });
    const body: unknown = res.ok ? await res.json() : null;
    if (isPingReply(body) && pingMatches(body, projectRoot)) return { port: info.port };
  } catch {
    // fall through
  }
  return { error: `No live village server for ${projectRoot} on port ${info.port}. ${hint}` };
}

async function fetchState(port: number): Promise<StateResponse> {
  const res = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(STATE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`GET /api/state returned ${res.status}`);
  const parsed = parseStateResponse(await res.json());
  if ('error' in parsed) throw new Error(`malformed /api/state reply: ${parsed.error}`);
  return parsed.response;
}

async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, path);
}

export async function run(args: string[]): Promise<number> {
  const parsed = parseRecordArgs(args);
  if (!parsed.ok) {
    process.stderr.write(`haunted-chronicle record: ${parsed.error}\n\n${USAGE}`);
    return 1;
  }
  const out = resolve(parsed.out);
  const projectRoot = realpathSync(process.cwd());

  const live = await findLivePort(projectRoot);
  if ('error' in live) {
    log(live.error);
    return 1;
  }
  const { port } = live;

  let rec: FrameRecorder;
  try {
    rec = startRecorder(await fetchState(port));
  } catch (err) {
    log(`could not read the village state: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  // --- saving ---
  let writtenRevision = -1;
  let writing: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => {
    writing = writing.then(async () => {
      const revision = rec.revision;
      if (revision === writtenRevision) return;
      try {
        await writeAtomic(out, printRecording(toRecording(rec), 'v2'));
        writtenRevision = revision;
      } catch (err) {
        log(`could not write ${out}: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    return writing;
  };
  await save();
  log(`recording village on port ${port} to ${out} (stop with Ctrl+C)`);

  // --- stopping ---
  let stopping = false;
  let stopReason = '';
  let resolveStop!: () => void;
  const stopped = new Promise<void>((r) => (resolveStop = r));
  const stop = (reason: string): void => {
    if (stopping) return;
    stopping = true;
    stopReason = reason;
    resolveStop();
  };
  const onSigint = (): void => stop('interrupted');
  const onSigterm = (): void => stop('terminated');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  const durationTimer = parsed.durationMs !== undefined ? setTimeout(() => stop('duration reached'), parsed.durationMs) : undefined;
  const flushTimer = setInterval(() => void save(), FLUSH_MS);

  // --- following state (coalesced) ---
  let inflight: Promise<void> | null = null;
  let pending = false;
  const requestState = (): void => {
    if (inflight) {
      pending = true;
      return;
    }
    inflight = (async () => {
      do {
        pending = false;
        try {
          const added = addState(rec, await fetchState(port));
          if (added > 0) {
            const last = rec.frames[rec.frames.length - 1]!;
            log(`frame ${rec.frames.length} at ${last.atMs} ms${last.signal ? ` (${last.signal})` : ''}`);
          }
        } catch (err) {
          log(`state fetch failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      } while (pending && !stopping);
    })().finally(() => {
      inflight = null;
    });
  };

  const stream = new AbortController();
  const follow = (async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
      signal: stream.signal,
      headers: { accept: 'text/event-stream' },
    });
    if (!res.ok || !res.body) throw new Error(`GET /api/events returned ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const split = splitSse(buffer);
      buffer = split.rest;
      if (split.events.includes('world')) requestState();
    }
  })().then(
    () => stop('the village stream ended'),
    (err: unknown) => {
      if (!stopping) stop(`the village stream failed (${err instanceof Error ? err.message : String(err)})`);
    },
  );

  await stopped;
  stream.abort();
  clearInterval(flushTimer);
  if (durationTimer) clearTimeout(durationTimer);
  process.off('SIGINT', onSigint);
  process.off('SIGTERM', onSigterm);
  await follow;
  if (inflight) await inflight;
  await save();
  log(`${stopReason}; saved ${rec.frames.length} frame(s) to ${out}`);
  return writtenRevision === rec.revision ? 0 : 1;
}
