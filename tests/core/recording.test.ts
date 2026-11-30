import { describe, expect, it } from "vitest";
import { parseRecording, printRecording, type Recording } from "@core/recording";
import type { Snapshot } from "@core/types";

const snap = (projectName: string): Snapshot => ({
  projectName,
  files: [{ path: "src/a.ts" }],
  omittedFileCount: 0,
  importEdges: [],
  tasks: [{ specName: "s", line: 3, text: "do it", done: false, optional: false }],
  testFailures: [],
  secretFindings: [],
});

const sample: Recording = {
  frames: [
    { atMs: 0, snapshot: snap("p") },
    { atMs: 500, snapshot: snap("p"), signal: "prompt" },
    { atMs: 500, snapshot: snap("p") },
    { atMs: 900, snapshot: snap("p"), signal: "finish" },
  ],
};

describe("Recording codec", () => {
  it("round-trips and prints stably", () => {
    const text = printRecording(sample);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "frames": [');
    const parsed = parseRecording(text);
    expect(parsed).toEqual({ recording: sample });
    if (!("recording" in parsed)) throw new Error("expected recording");
    expect(printRecording(parsed.recording)).toBe(text);
  });

  it("accepts an already-parsed value and an empty frame list", () => {
    expect(parseRecording({ frames: [] })).toEqual({ recording: { frames: [] } });
  });

  it("defaults a missing task optional field to false", () => {
    const raw = JSON.parse(printRecording(sample, "v1"));
    delete raw.frames[0].snapshot.tasks[0].optional;
    const parsed = parseRecording(raw);
    expect("recording" in parsed && parsed.recording.frames[0]!.snapshot.tasks[0]!.optional).toBe(false);
  });

  it("rejects a decreasing atMs and names the field", () => {
    const bad = JSON.parse(printRecording(sample, "v1"));
    bad.frames[3].atMs = 100;
    const parsed = parseRecording(bad);
    expect("error" in parsed && parsed.error).toMatch(/"frames\[3\]\.atMs"/);
  });

  it("names nested and top-level bad fields without throwing", () => {
    const bad = JSON.parse(printRecording(sample, "v1"));
    bad.frames[1].snapshot.files[0].path = 7;
    expect(parseRecording(bad)).toEqual({
      error: 'invalid field "frames[1].snapshot.files[0].path": expected string',
    });
    bad.frames[1].snapshot.files[0].path = "x";
    bad.frames[2].signal = "jinx";
    expect("error" in parseRecording(bad) && (parseRecording(bad) as { error: string }).error).toMatch(
      /"frames\[2\]\.signal"/,
    );
    expect(parseRecording("{not json")).toEqual({ error: 'invalid field "(root)": not valid JSON' });
    expect(parseRecording({})).toEqual({ error: 'invalid field "frames": expected array' });
    expect(parseRecording({ frames: [{ atMs: -1, snapshot: snap("p") }] })).toEqual({
      error: 'invalid field "frames[0].atMs": expected non-negative number',
    });
    expect(parseRecording({ frames: [{ atMs: 0 }] })).toEqual({
      error: 'invalid field "frames[0].snapshot": expected object',
    });
  });
});
