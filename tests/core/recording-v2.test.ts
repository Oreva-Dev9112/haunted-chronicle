// Recording format version 2: keyframes plus diffs (task 23.7).
// **Validates: Requirements 19.8**
import { describe, expect, it } from "vitest";
import {
  KEYFRAME_EVERY,
  encodeRecordingV2,
  expandRecording,
  parseRecording,
  printRecording,
  type Recording,
} from "@core/recording";
import type { Snapshot } from "@core/types";
import bundled from "../../src/demo/recording.json";
import { syntheticSession } from "../demo/synthetic-session";

const snap = (files: string[], done = false): Snapshot => ({
  projectName: "p",
  files: files.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [{ specName: "s", line: 3, text: "do it", done, optional: false }],
  testFailures: [],
  secretFindings: [],
});

const small: Recording = {
  frames: [
    { atMs: 0, snapshot: snap(["a.ts", "b.ts"]) },
    { atMs: 10, snapshot: snap(["a.ts", "b.ts", "c.ts"]), signal: "prompt" },
    { atMs: 20, snapshot: snap(["a.ts", "c.ts"], true) },
    { atMs: 30, snapshot: snap(["a.ts", "c.ts"], true), signal: "finish" },
  ],
};

const MB = 1024 * 1024;

describe("Recording version 2", () => {
  it("parses version 1 with and without a version field, and the shipped placeholder", () => {
    const v1 = JSON.parse(printRecording(small, "v1"));
    expect(v1.version).toBeUndefined();
    expect(parseRecording(v1)).toEqual({ recording: small });
    expect(parseRecording({ ...v1, version: 1 })).toEqual({ recording: small });
    expect(parseRecording({ ...v1, version: 3 })).toEqual({ error: 'invalid field "version": expected 1 or 2' });
    const shipped = parseRecording(bundled);
    expect("recording" in shipped && shipped.recording.frames.length).toBeGreaterThan(0);
  });

  it("writes keyframes plus diffs and round-trips to the same snapshots", () => {
    const text = printRecording(small, "v2");
    const file = JSON.parse(text);
    expect(file.version).toBe(2);
    expect(file.frames[0].snapshot).toBeDefined();
    expect(file.frames[1].diff).toEqual({ files: { at: 2, remove: 0, insert: [{ path: "c.ts" }] } });
    expect(file.frames[3].diff).toEqual({});
    expect(parseRecording(text)).toEqual({ recording: small });
    expect(expandRecording(file)).toEqual({ recording: small });
    expect(printRecording(small, "v2")).toBe(text);
  });

  it("puts a full snapshot every KEYFRAME_EVERY frames", () => {
    const long: Recording = { frames: Array.from({ length: 2 * KEYFRAME_EVERY + 20 }, (_, i) => ({ atMs: i, snapshot: snap([`f${i}.ts`]) })) };
    const frames = encodeRecordingV2(long).frames;
    const keyframes = frames.flatMap((f, i) => (f.snapshot ? [i] : []));
    expect(keyframes).toEqual([0, KEYFRAME_EVERY, 2 * KEYFRAME_EVERY]);
  });

  it("auto picks the shorter format", () => {
    for (const r of [{ frames: [] }, { frames: [small.frames[0]!] }, small]) {
      const v1 = printRecording(r, "v1");
      const v2 = printRecording(r, "v2");
      expect(printRecording(r)).toBe(v2.length < v1.length ? v2 : v1);
    }
  });

  it("rejects a corrupted diff and names the frame", () => {
    const file = JSON.parse(printRecording(small, "v2"));
    const bad = (mutate: (f: typeof file) => void): string => {
      const copy = JSON.parse(JSON.stringify(file));
      mutate(copy);
      const r = parseRecording(copy);
      return "error" in r ? r.error : "parsed";
    };
    expect(bad((f) => (f.frames[1].diff.files.remove = 9))).toMatch(/^invalid field "frames\[1\]\.diff\.files\.remove"/);
    expect(bad((f) => (f.frames[2].diff.tasks.at = -1))).toMatch(/^invalid field "frames\[2\]\.diff\.tasks\.at"/);
    expect(bad((f) => (f.frames[1].diff.files.insert = [{ path: 7 }]))).toBe(
      'invalid field "frames[1].snapshot.files[2].path": expected string',
    );
    expect(bad((f) => (f.frames[3].diff = { bogus: 1 }))).toBe('invalid field "frames[3].diff.bogus": unknown field');
    expect(bad((f) => (f.frames[3].diff = [1]))).toBe('invalid field "frames[3].diff": expected object');
    expect(bad((f) => (f.frames[0] = { atMs: 0, diff: {} }))).toMatch(/^invalid field "frames\[0\]\.diff"/);
    expect(bad((f) => (f.frames[2].snapshot = small.frames[2]!.snapshot))).toMatch(/^invalid field "frames\[2\]\.diff"/);
  });

  it("keeps a 220-file, 600-frame session under 2 MB", () => {
    const rec = syntheticSession({ files: 220, frames: 600, durationMs: 90 * 60_000 });
    expect(rec.frames[0]!.snapshot.files).toHaveLength(220);
    const v1 = printRecording(rec, "v1");
    const v2 = printRecording(rec, "v2");
    console.log(`synthetic 220 files x 600 frames: v1 ${(v1.length / MB).toFixed(2)} MB, v2 ${(v2.length / MB).toFixed(2)} MB`);
    expect(v1.length).toBeGreaterThan(2 * MB);
    expect(v2.length).toBeLessThan(2 * MB);
    expect(parseRecording(v2)).toEqual({ recording: rec });
  }, 60_000);
});
