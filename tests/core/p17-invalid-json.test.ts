// Feature: haunted-chronicle, Property 17: Invalid Snapshot JSON never throws
// **Validates: Requirements 20.4, 10.15**
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseSnapshot, printSnapshot } from '@core/snapshot';
import type { Snapshot } from '@core/types';

const runs = { numRuns: 200 };

const validSnapshot: Snapshot = {
  projectName: 'demo',
  files: [{ path: 'a.ts' }, { path: 'b.ts' }],
  omittedFileCount: 0,
  importEdges: [{ from: 'a.ts', to: 'b.ts' }],
  tasks: [{ specName: 's', line: 3, text: 't', done: false, optional: false }],
  testFailures: [{ testFile: 'a.test.ts', message: 'm', stackFrames: [{ path: 'a.ts', line: 1 }] }],
  secretFindings: [{ path: 'a.ts', line: 2, pattern: 'p' }],
};

const topKeys = Object.keys(validSnapshot) as (keyof Snapshot)[];

// A value no field accepts (not string, integer, boolean, array or object).
const badValue = fc.constantFrom<unknown>(null, 1.5, -1, 'x', true, [], {});

function isError(r: unknown): r is { error: string } {
  return typeof r === 'object' && r !== null && 'error' in r && typeof (r as { error: unknown }).error === 'string';
}

describe('Property 17: Invalid Snapshot JSON never throws', () => {
  it('arbitrary strings never throw', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (s) => {
        const r = parseSnapshot(s);
        expect('snapshot' in r || 'error' in r).toBe(true);
      }),
      runs,
    );
  });

  it('arbitrary JSON values never throw and are rejected unless they are valid snapshots', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const r = parseSnapshot(JSON.stringify(v));
        expect(isError(r)).toBe(true);
      }),
      runs,
    );
  });

  it('removing or mistyping a top-level field returns an error naming that field', () => {
    fc.assert(
      fc.property(fc.constantFrom(...topKeys), fc.boolean(), badValue, (key, remove, bad) => {
        const obj: Record<string, unknown> = JSON.parse(printSnapshot(validSnapshot));
        if (remove) delete obj[key];
        else obj[key] = bad;
        // A mistyped value may happen to be valid (e.g. [] for a list field); skip those.
        fc.pre(remove || !(typeof bad === 'string' && key === 'projectName') && !(Array.isArray(bad) && Array.isArray(validSnapshot[key])));
        const r = parseSnapshot(JSON.stringify(obj));
        expect(isError(r)).toBe(true);
        if (isError(r)) expect(r.error).toContain(`"${key}"`);
      }),
      runs,
    );
  });

  it('removing or mistyping a nested field returns an error naming the nested path', () => {
    const nested: [string, (o: any) => Record<string, unknown>, string][] = [
      ['files[0].path', (o) => o.files[0], 'path'],
      ['importEdges[0].to', (o) => o.importEdges[0], 'to'],
      ['tasks[0].done', (o) => o.tasks[0], 'done'],
      ['tasks[0].line', (o) => o.tasks[0], 'line'],
      ['testFailures[0].message', (o) => o.testFailures[0], 'message'],
      ['testFailures[0].stackFrames[0].line', (o) => o.testFailures[0].stackFrames[0], 'line'],
      ['secretFindings[0].pattern', (o) => o.secretFindings[0], 'pattern'],
    ];
    fc.assert(
      fc.property(fc.constantFrom(...nested), fc.boolean(), (entry, remove) => {
        const [path, pick, leaf] = entry;
        const obj = JSON.parse(printSnapshot(validSnapshot));
        const target = pick(obj);
        if (remove) delete target[leaf];
        else target[leaf] = null;
        const r = parseSnapshot(JSON.stringify(obj));
        expect(isError(r)).toBe(true);
        if (isError(r)) expect(r.error).toContain(path);
      }),
      runs,
    );
  });

  it('truncated valid snapshot text never throws', () => {
    const printed = printSnapshot(validSnapshot);
    fc.assert(
      fc.property(fc.nat({ max: printed.length - 1 }), (n) => {
        const r = parseSnapshot(printed.slice(0, n));
        expect(isError(r)).toBe(true);
      }),
      runs,
    );
  });
});
