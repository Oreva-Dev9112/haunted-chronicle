// Feature: haunted-chronicle, Property 16: For all valid Recordings R (frames with non-decreasing atMs), parseRecording(printRecording(R)) equals R, including every frame's atMs; for all frame lists with a decreasing atMs, parseRecording returns an error naming the field.
// **Validates: Requirements 19.8**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseRecording, printRecording, type Recording, type RecordingFormat } from "@core/recording";
import type { Snapshot } from "@core/types";

const path = fc.constantFrom("src/a.ts", "src/b.ts", "src/c/d.ts", "tests/a.test.ts", "README.md");
const line = fc.integer({ min: 0, max: 40 });
const snapshot: fc.Arbitrary<Snapshot> = fc.record({
  projectName: fc.constantFrom("p", "q"),
  files: fc.array(path.map((p) => ({ path: p })), { maxLength: 5 }),
  omittedFileCount: fc.integer({ min: 0, max: 3 }),
  importEdges: fc.array(fc.record({ from: path, to: path }), { maxLength: 4 }),
  tasks: fc.array(fc.record({ specName: fc.constant("s"), line, text: fc.string({ maxLength: 8 }), done: fc.boolean(), optional: fc.boolean() }), { maxLength: 4 }),
  testFailures: fc.array(
    fc.record({ testFile: path, message: fc.string({ maxLength: 8 }), stackFrames: fc.array(fc.record({ path, line }), { maxLength: 2 }) }),
    { maxLength: 2 },
  ),
  secretFindings: fc.array(fc.record({ path, line, pattern: fc.constantFrom("aws", "jwt") }), { maxLength: 2 }),
});
const recording: fc.Arbitrary<Recording> = fc
  .array(fc.tuple(fc.nat({ max: 5000 }), snapshot, fc.option(fc.constantFrom("prompt" as const, "finish" as const), { nil: undefined })), { maxLength: 60 })
  .map((rows) => {
    let atMs = 0;
    return {
      frames: rows.map(([gap, s, signal]) => {
        atMs += gap;
        return signal === undefined ? { atMs, snapshot: s } : { atMs, snapshot: s, signal };
      }),
    };
  });

describe("Property 16: Recording round trip", () => {
  it.each<RecordingFormat>(["v1", "v2", "auto"])("parse(print(R, %s)) equals R", (format) => {
    fc.assert(
      fc.property(recording, (r) => {
        expect(parseRecording(printRecording(r, format))).toEqual({ recording: r });
      }),
      { numRuns: 100 },
    );
  });

  it("rejects a decreasing atMs in either format, naming the field", () => {
    fc.assert(
      fc.property(recording.filter((r) => r.frames.length >= 2 && r.frames.at(-2)!.atMs > 0), fc.constantFrom<RecordingFormat>("v1", "v2"), (r, format) => {
        const file = JSON.parse(printRecording(r, format));
        const i = r.frames.length - 1;
        file.frames[i].atMs = r.frames[i - 1]!.atMs - 0.5;
        const result = parseRecording(file);
        expect("error" in result && result.error).toMatch(new RegExp(`^invalid field "frames\\[${i}\\]\\.atMs": decreases`));
      }),
      { numRuns: 100 },
    );
  });
});
