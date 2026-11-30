// Recording codec for the hosted demo (requirement 19.8). Pure: no I/O, no clock.
import { validateSnapshot } from "./snapshot";
import type { Snapshot } from "./types";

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

export type RecordingParseResult = { recording: Recording } | { error: string };

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      if (obj[k] !== undefined) out[k] = sortKeys(obj[k]);
    }
    return out;
  }
  return value;
}

/** Stable JSON: keys sorted at every level, 2-space indent, trailing newline. */
export function printRecording(recording: Recording): string {
  return JSON.stringify(sortKeys(recording), null, 2) + "\n";
}

function fieldError(field: string, reason: string): { error: string } {
  return { error: `invalid field "${field}": ${reason}` };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Validates a Recording given as JSON text or an already-parsed value. Never throws; returns
 * `{ error }` naming the first invalid field, including a decreasing `frames[i].atMs`.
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
  const rawFrames = raw["frames"];
  if (!Array.isArray(rawFrames)) return fieldError("frames", "expected array");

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

    const parsed = validateSnapshot(f["snapshot"], `${at}.snapshot.`);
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
