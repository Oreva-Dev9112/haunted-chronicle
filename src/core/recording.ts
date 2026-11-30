// Recording codec for the hosted demo (requirement 19.8). Pure: no I/O, no clock.
//
// Two file formats, both read by `parseRecording`, which always returns full Snapshots:
// - version 1 (no `version` field, or `version: 1`): every frame holds a full `snapshot`.
// - version 2 (`version: 2`): frame 0 and every KEYFRAME_EVERY-th frame hold a full `snapshot`;
//   the others hold a `diff` from the previous frame's Snapshot (see recording-diff.ts).
import { applyDiff, diffSnapshots, sortKeys, type SnapshotDiff } from "./recording-diff";
import { validateSnapshot } from "./snapshot";
import type { Snapshot } from "./types";

export type { SnapshotDiff } from "./recording-diff";
export type RecordingSignal = "prompt" | "finish";

/** One recorded step. `atMs` is milliseconds since the start of the recording. */
export interface RecordingFrame {
  atMs: number;
  snapshot: Snapshot;
  signal?: RecordingSignal;
}

/** A recorded session. Frame `atMs` values are non-decreasing. */
export interface Recording {
  frames: RecordingFrame[];
}

/** A version 2 frame as stored in the file: a full `snapshot` (keyframe) or a `diff`. */
export type RecordingFrameV2 = { atMs: number; signal?: RecordingSignal } & (
  | { snapshot: Snapshot; diff?: undefined }
  | { diff: SnapshotDiff; snapshot?: undefined }
);

export interface RecordingFileV2 {
  version: 2;
  frames: RecordingFrameV2[];
}

/** A full Snapshot every this many frames, so one bad diff only affects frames up to the next one. */
export const KEYFRAME_EVERY = 100;

export type RecordingFormat = "auto" | "v1" | "v2";
export type RecordingParseResult = { recording: Recording } | { error: string };

/** Version 2 form of a Recording: keyframes every KEYFRAME_EVERY frames, diffs in between. */
export function encodeRecordingV2(recording: Recording): RecordingFileV2 {
  const frames = recording.frames.map((f, i): RecordingFrameV2 => {
    const base = { atMs: f.atMs, ...(f.signal !== undefined ? { signal: f.signal } : {}) };
    if (i % KEYFRAME_EVERY === 0) return { ...base, snapshot: f.snapshot };
    return { ...base, diff: diffSnapshots(recording.frames[i - 1]!.snapshot, f.snapshot) };
  });
  return { version: 2, frames };
}

/** Stable JSON: keys sorted at every level, 2-space indent, trailing newline (version 1). */
const stable = (value: unknown): string => JSON.stringify(sortKeys(value), null, 2) + "\n";

/** Stable JSON for version 2: keys sorted, one compact frame per line, trailing newline. */
function stableV2(file: RecordingFileV2): string {
  const lines = file.frames.map((f) => "    " + JSON.stringify(sortKeys(f)));
  const frames = lines.length === 0 ? "[]" : "[\n" + lines.join(",\n") + "\n  ]";
  return `{\n  "frames": ${frames},\n  "version": 2\n}\n`;
}

/**
 * Prints a Recording. `v1` writes full Snapshots (indented), `v2` keyframes plus diffs (one compact
 * frame per line), and `auto` (the default) whichever text is shorter, preferring v1 on a tie.
 * Output is deterministic.
 */
export function printRecording(recording: Recording, format: RecordingFormat = "auto"): string {
  if (format === "v1") return stable(recording);
  const v2 = stableV2(encodeRecordingV2(recording));
  if (format === "v2") return v2;
  const v1 = stable(recording);
  return v2.length < v1.length ? v2 : v1;
}

function fieldError(field: string, reason: string): { error: string } {
  return { error: `invalid field "${field}": ${reason}` };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Validates and expands the frames of either version into full Snapshots. In version 2 each diff
 * is applied to the previous frame's Snapshot and the result is validated as a Snapshot, so a bad
 * diff is rejected with an error naming its frame.
 */
function readFrames(rawFrames: unknown[], version: 1 | 2): RecordingParseResult {
  const frames: RecordingFrame[] = [];
  let prevAtMs = 0;
  for (let i = 0; i < rawFrames.length; i++) {
    const at = `frames[${i}]`;
    const f: unknown = rawFrames[i];
    if (!isObj(f)) return fieldError(at, "expected object");
    const atMs = f["atMs"];
    if (typeof atMs !== "number" || !Number.isFinite(atMs) || atMs < 0) {
      return fieldError(`${at}.atMs`, "expected non-negative number");
    }
    if (i > 0 && atMs < prevAtMs) {
      return fieldError(`${at}.atMs`, `decreases (${atMs} < ${prevAtMs})`);
    }
    prevAtMs = atMs;
    let rawSnapshot: unknown = f["snapshot"];
    if (version === 2) {
      const hasDiff = f["diff"] !== undefined;
      const hasSnapshot = f["snapshot"] !== undefined;
      if (hasDiff && hasSnapshot) return fieldError(`${at}.diff`, "a frame holds a snapshot or a diff, not both");
      if (hasDiff) {
        if (i === 0) return fieldError(`${at}.diff`, "the first frame must hold a full snapshot");
        const applied = applyDiff(frames[i - 1]!.snapshot, f["diff"], `${at}.diff.`);
        if ("error" in applied) return applied;
        rawSnapshot = applied.merged;
      }
    }
    const parsed = validateSnapshot(rawSnapshot, `${at}.snapshot.`);
    if ("error" in parsed) return { error: parsed.error };
    const signal = f["signal"];
    if (signal !== undefined && signal !== "prompt" && signal !== "finish") {
      return fieldError(`${at}.signal`, 'expected "prompt" or "finish"');
    }
    const frame: RecordingFrame = { atMs, snapshot: parsed.snapshot };
    if (signal !== undefined) frame.signal = signal;
    frames.push(frame);
  }
  return { recording: { frames } };
}

/** Validates a version 2 file value and expands it to a Recording of full Snapshots. */
export function expandRecording(file: unknown): RecordingParseResult {
  if (!isObj(file)) return fieldError("(root)", "expected object");
  if (file["version"] !== 2) return fieldError("version", "expected 2");
  const rawFrames = file["frames"];
  if (!Array.isArray(rawFrames)) return fieldError("frames", "expected array");
  return readFrames(rawFrames, 2);
}

/**
 * Validates a Recording of version 1 or 2 given as JSON text or an already-parsed value. Never
 * throws; returns `{ error }` naming the first invalid field, including a decreasing
 * `frames[i].atMs` or a bad `frames[i].diff`.
 */
export function parseRecording(input: unknown): RecordingParseResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return fieldError("(root)", "not valid JSON");
    }
  }
  if (!isObj(raw)) return fieldError("(root)", "expected object");
  const version = raw["version"];
  if (version === 2) return expandRecording(raw);
  if (version !== undefined && version !== 1) return fieldError("version", "expected 1 or 2");
  const rawFrames = raw["frames"];
  if (!Array.isArray(rawFrames)) return fieldError("frames", "expected array");
  return readFrames(rawFrames, 1);
}
