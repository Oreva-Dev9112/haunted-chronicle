// Demo pacing (task 35): the committed real recording gets enough time for each story beat.
// **Validates: Requirements 19.3, 19.8**
import { describe, expect, it } from "vitest";
import { parseRecording } from "@core/recording";
import bundled from "../../src/demo/recording.json";
import { FIT, MAX_GAP_MS, fitTimeline } from "../../src/demo/recordingPlayer";

describe("committed recording pacing", () => {
  it("caps idle gaps at 8 s and keeps FIT otherwise unchanged", () => {
    expect(MAX_GAP_MS).toBe(8000);
    expect(FIT).toEqual({ maxGapMs: 8000, targetMs: 180_000, minFrameMs: 300 });
  });

  it("plays between 60 s and 180 s with the shipped FIT options", () => {
    const parsed = parseRecording(bundled);
    if ("error" in parsed) throw new Error(parsed.error);
    const t = fitTimeline(parsed.recording.frames, FIT);
    expect(t.durationMs).toBeGreaterThanOrEqual(60_000);
    expect(t.durationMs).toBeLessThanOrEqual(180_000);
  });
});
