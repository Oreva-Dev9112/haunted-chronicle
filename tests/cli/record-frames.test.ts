import { describe, expect, it } from 'vitest';
import type { StateResponse } from '@core/api';
import { parseRecording, printRecording } from '@core/recording';
import type { Snapshot } from '@core/types';
import { initialWorldState } from '@core/world';
import { parseRecordArgs } from '../../src/cli/args';
import { addState, splitSse, startRecorder, toRecording } from '../../src/cli/record-frames';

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
    expect(addState(rec, state(10_500, ['a.ts', 'b.ts']))).toBe(1);
    expect(addState(rec, state(11_000, ['a.ts', 'b.ts'], 'cursed'))).toBe(1);
    expect(addState(rec, state(11_500, ['a.ts', 'b.ts'], 'cursed'))).toBe(0); // prompt only once
    expect(addState(rec, state(12_000, ['a.ts'], 'cursed', true))).toBe(1);
    expect(addState(rec, state(12_500, ['a.ts'], 'cursed', true))).toBe(0); // finish only on the turn
    expect(rec.frames.map((f) => [f.atMs, f.signal ?? null])).toEqual([
      [0, null],
      [500, null],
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
    expect(rec.frames.map((f) => f.atMs)).toEqual([0, 1000, 1000]);
  });

  it('puts the signals on the first frames when recording starts after the curse', () => {
    const rec = startRecorder(state(0, ['a.ts'], 'cursed', true));
    expect(rec.frames.map((f) => f.signal)).toEqual(['prompt', 'finish']);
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
