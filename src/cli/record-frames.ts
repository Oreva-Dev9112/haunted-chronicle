/**
 * Pure parts of `haunted-chronicle record` (req 19.9): turning a sequence of validated
 * `GET /api/state` replies into Recording frames, and splitting the SSE byte stream into events.
 * No I/O and no clock: time comes from each reply's `serverTimeMs`.
 */
import type { StateResponse } from '@core/api';
import type { Recording, RecordingFrame } from '@core/recording';
import { printSnapshot } from '@core/snapshot';

export interface FrameRecorder {
  /** `serverTimeMs` of the first reply; frame `atMs` is measured from here. */
  readonly startServerMs: number;
  readonly frames: RecordingFrame[];
  lastSnapshotText: string;
  lastAtMs: number;
  promptRecorded: boolean;
  wasFinished: boolean;
}

/**
 * Starts a recording from the first state reply: frame 0 at `atMs: 0`. If the village is already
 * cursed (or finished) when recording starts, the signal goes on the first frames so a replay
 * reaches the same state.
 */
export function startRecorder(first: StateResponse): FrameRecorder {
  const rec: FrameRecorder = {
    startServerMs: first.serverTimeMs,
    frames: [],
    lastSnapshotText: '',
    lastAtMs: 0,
    promptRecorded: false,
    wasFinished: false,
  };
  addState(rec, first, true);
  return rec;
}

/**
 * Adds one state reply. Records a frame when the Snapshot changed, a `prompt` frame the first time
 * the phase is `cursed`, and a `finish` frame each time `finished` turns true. `atMs` is the server
 * clock minus the recording start, clamped so it never decreases. Returns the number of new frames.
 */
export function addState(rec: FrameRecorder, state: StateResponse, force = false): number {
  const before = rec.frames.length;
  const atMs = Math.max(rec.lastAtMs, state.serverTimeMs - rec.startServerMs, 0);
  const snapshotText = printSnapshot(state.snapshot);
  const changed = force || snapshotText !== rec.lastSnapshotText;
  const prompt = !rec.promptRecorded && state.world.phase === 'cursed';
  const finish = !rec.wasFinished && state.world.finished;

  const push = (signal?: RecordingFrame['signal']): void => {
    const frame: RecordingFrame = { atMs, snapshot: state.snapshot };
    if (signal) frame.signal = signal;
    rec.frames.push(frame);
  };

  if (prompt && finish) {
    push('prompt');
    push('finish');
  } else if (prompt) {
    push('prompt');
  } else if (finish) {
    push('finish');
  } else if (changed) {
    push();
  }

  if (prompt) rec.promptRecorded = true;
  rec.wasFinished = state.world.finished;
  rec.lastSnapshotText = snapshotText;
  if (rec.frames.length > before) rec.lastAtMs = atMs;
  return rec.frames.length - before;
}

export function toRecording(rec: FrameRecorder): Recording {
  return { frames: rec.frames.slice() };
}

/**
 * Splits buffered SSE text into complete messages. Returns the `event:` name of each complete
 * message (`message` when none is given; comment-only blocks are skipped) and the unfinished rest.
 */
export function splitSse(buffer: string): { events: string[]; rest: string } {
  const text = buffer.replace(/\r\n?/g, '\n');
  const blocks = text.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l !== '' && !l.startsWith(':'));
    if (lines.length === 0) continue;
    const ev = lines.find((l) => l.startsWith('event:'));
    events.push(ev ? ev.slice('event:'.length).trim() : 'message');
  }
  return { events, rest };
}
