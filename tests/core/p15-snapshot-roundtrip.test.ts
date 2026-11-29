// Feature: haunted-chronicle, Property 15: Snapshot round trip
// **Validates: Requirements 20.3**
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseSnapshot, printSnapshot } from '@core/snapshot';
import type { Snapshot } from '@core/types';

const text = fc.string({ maxLength: 30 });
const pathArb = fc.string({ minLength: 1, maxLength: 30 });
const nat = fc.nat({ max: 100000 });

const snapshotArb: fc.Arbitrary<Snapshot> = fc.record({
  projectName: text,
  files: fc
    .uniqueArray(pathArb, { maxLength: 15 })
    .map((ps) => ps.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((path) => ({ path }))),
  omittedFileCount: nat,
  importEdges: fc.array(fc.record({ from: pathArb, to: pathArb }), { maxLength: 15 }),
  tasks: fc.array(
    fc.record({ specName: text, line: nat, text, done: fc.boolean(), optional: fc.boolean() }),
    { maxLength: 15 },
  ),
  testFailures: fc.array(
    fc.record({
      testFile: pathArb,
      message: text,
      stackFrames: fc.array(fc.record({ path: pathArb, line: nat }), { maxLength: 5 }),
    }),
    { maxLength: 8 },
  ),
  secretFindings: fc.array(fc.record({ path: pathArb, line: nat, pattern: text }), { maxLength: 8 }),
});

describe('Property 15: Snapshot round trip', () => {
  it('parse(print(s)) equals s and print(parse(print(s))) equals print(s)', () => {
    fc.assert(
      fc.property(snapshotArb, (s) => {
        const printed = printSnapshot(s);
        const parsed = parseSnapshot(printed);
        expect('snapshot' in parsed).toBe(true);
        if (!('snapshot' in parsed)) return;
        expect(parsed.snapshot).toEqual(s);
        expect(printSnapshot(parsed.snapshot)).toBe(printed);
      }),
      { numRuns: 200 },
    );
  });
});
