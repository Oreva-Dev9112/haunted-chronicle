import { describe, expect, it } from 'vitest';
import type { StateResponse } from '@core/api';
import { parseRecording, printRecording } from '@core/recording';
import type { Snapshot } from '@core/types';
import { initialWorldState } from '@core/world';
import { parseRecordArgs } from '../../src/cli/args';
import type { RecordingFrame } from '@core/recording';
import { addState, pushFrame, splitSse, startRecorder, toRecording } from '../../src/cli/record-frames';

const snap = (files: string[]): Snapshot => ({
  projectName: 'p',
  files: files.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});

const state = (serverTimeMs: number, files: string[], phase: 'cozy' | 'cursed' = 'cozy', finished = false): StateResponse => ({
  snapshot: snap(files),
  world: { ...initialWorldState(), phase, finished },
  problems: [],
  serverTimeMs,
});

describe('frame recorder', () => {
  it('measures atMs from the first reply and records only changes and signals', () => {
    const rec = startRecorder(state(10_000, ['a.ts']));
    expect(addState(rec, state(10_200, ['a.ts']))).toBe(0); // unchanged
    expect(addState(rec, state(10_500, ['a.ts', 'b.ts']))).toBe(0); // merged into frame 0 (< 1 s)
    expect(addState(rec, state(11_000, ['a.ts', 'b.ts'], 'cursed'))).toBe(1);
    expect(addState(rec, state(11_500, ['a.ts', 'b.ts'], 'cursed'))).toBe(0); // prompt only once
    expect(addState(rec, state(12_000, ['a.ts'], 'cursed', true))).toBe(1);
    expect(addState(rec, state(12_500, ['a.ts'], 'cursed', true))).toBe(0); // finish only on the turn
    expect(rec.frames.map((f) => [f.atMs, f.signal ?? null])).toEqual([
      [0, null],
      [1000, 'prompt'],
      [2000, 'finish'],
    ]);
    const parsed = parseRecording(printRecording(toRecording(rec)));
    expect('recording' in parsed).toBe(true);
  });

  it('never lets atMs decrease when the server clock steps back', () => {
    const rec = startRecorder(state(5_000, ['a.ts']));
    addState(rec, state(6_000, ['b.ts']));
    addState(rec, state(5_500, ['c.ts']));
    expect(rec.frames.map((f) => f.atMs)).toEqual([0, 1000]);
    expect(rec.frames[1]!.snapshot.files).toEqual([{ path: 'c.ts' }]);
  });

  it('puts the signals on the first frames when recording starts after the curse', () => {
    const rec = startRecorder(state(0, ['a.ts'], 'cursed', true));
    expect(rec.frames.map((f) => f.signal)).toEqual(['prompt', 'finish']);
  });
});

describe('pushFrame (task 23.8)', () => {
  const f = (atMs: number, tag: string, signal?: 'prompt' | 'finish'): RecordingFrame => ({ atMs, snapshot: snap([tag]), ...(signal ? { signal } : {}) });
  const run = (input: RecordingFrame[]) => {
    const frames: RecordingFrame[] = [];
    for (const x of input) pushFrame(frames, x);
    return frames.map((x) => [x.atMs, x.snapshot.files[0]!.path, x.signal ?? null]);
  };
  it('merges frames less than 1 s after the last kept frame, keeping its atMs and the newer Snapshot', () => {
    expect(run([f(0, 'a'), f(400, 'b'), f(999, 'c'), f(1000, 'd'), f(2500, 'e'), f(3400, 'f')])).toEqual([
      [0, 'c', null],
      [1000, 'd', null],
      [2500, 'f', null],
    ]);
  });
  it('keeps every signal: carries one over, never merges two, never overwrites a finish', () => {
    expect(run([f(0, 'a'), f(300, 'b', 'prompt'), f(600, 'c')])).toEqual([[0, 'c', 'prompt']]);
    expect(run([f(0, 'a', 'prompt'), f(0, 'a', 'finish')])).toEqual([
      [0, 'a', 'prompt'],
      [0, 'a', 'finish'],
    ]);
    expect(run([f(0, 'a', 'finish'), f(500, 'b')])).toEqual([
      [0, 'a', 'finish'],
      [500, 'b', null],
    ]);
  });
  it('keeps atMs non-decreasing and every signal for generated bursts', () => {
    let seed = 1;
    const r = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let k = 0; k < 100; k++) {
      let t = 0;
      const input = Array.from({ length: 30 }, (_, i) => {
        t += Math.floor(r() * 1500);
        const x = r();
        return f(t, `p${i}`, x < 0.05 ? 'prompt' : x < 0.1 ? 'finish' : undefined);
      });
      const out: RecordingFrame[] = [];
      for (const x of input) pushFrame(out, x);
      for (let i = 1; i < out.length; i++) expect(out[i]!.atMs).toBeGreaterThanOrEqual(out[i - 1]!.atMs);
      const signals = (xs: RecordingFrame[]) => xs.flatMap((x) => (x.signal ? [x.signal] : []));
      expect(signals(out)).toEqual(signals(input));
      expect(out.at(-1)!.snapshot).toBe(input.at(-1)!.snapshot); // the latest state is never lost
      for (let i = 1; i < out.length; i++) {
        if (out[i]!.atMs - out[i - 1]!.atMs < 1000) expect(out[i - 1]!.signal === 'finish' || (out[i - 1]!.signal && out[i]!.signal)).toBeTruthy();
      }
    }
  });
});
describe('splitSse', () => {
  it('returns complete event names, skips comments, and keeps the rest', () => {
    const { events, rest } = splitSse('event: world\ndata: {}\n\n: ping\n\ndata: x\r\n\r\nevent: wor');
    expect(events).toEqual(['world', 'message']);
    expect(rest).toBe('event: wor');
  });
});

describe('parseRecordArgs', () => {
  it('parses --out and --duration in both forms', () => {
    expect(parseRecordArgs(['--out', 'r.json'])).toEqual({ ok: true, out: 'r.json' });
    expect(parseRecordArgs(['--out=r.json', '--duration=1.5'])).toEqual({ ok: true, out: 'r.json', durationMs: 1500 });
  });

  it('rejects a missing --out, a bad duration, and unknown options', () => {
    expect(parseRecordArgs([]).ok).toBe(false);
    expect(parseRecordArgs(['--out']).ok).toBe(false);
    expect(parseRecordArgs(['--out', 'r.json', '--duration', '0']).ok).toBe(false);
    expect(parseRecordArgs(['--out', 'r.json', '--duration', 'abc']).ok).toBe(false);
    expect(parseRecordArgs(['--out', 'r.json', '--bogus']).ok).toBe(false);
  });
});
