// Idle-gap compression in the demo player (task 23.7).
// **Validates: Requirements 19.3, 19.5**
import { describe, expect, it } from "vitest";
import type { Recording } from "@core/recording";
import type { Snapshot } from "@core/types";
import {
  MAX_GAP_MS,
  advancePlayer,
  compressTimeline,
  startPlayer,
  toRecordedTime,
  type PlayerState,
} from "../../src/demo/recordingPlayer";
import { syntheticSession } from "./synthetic-session";

const snap = (files: string[], failing = false): Snapshot => ({
  projectName: "demo",
  files: files.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: files.includes("src/b.ts") ? [{ from: "src/b.ts", to: "src/a.ts" }] : [],
  tasks: [{ specName: "s", line: 3, text: "do it", done: !failing, optional: false }],
  testFailures: failing ? [{ testFile: "tests/a.test.ts", message: "boom", stackFrames: [{ path: "src/a.ts", line: 4 }] }] : [],
  secretFindings: [],
});

/** Replays by ticking every `tickMs` of playback time, as DemoApp does. */
function replay(rec: Recording, compressed: boolean, tickMs = 100): PlayerState {
  const t = compressTimeline(rec.frames, compressed ? MAX_GAP_MS : Infinity);
  let s = advancePlayer(rec, startPlayer(), 0);
  for (let p = 0; p < t.durationMs + tickMs; p += tickMs) s = advancePlayer(rec, s, toRecordedTime(t, Math.min(p, t.durationMs)));
  return s;
}

describe("compressTimeline", () => {
  it("plays gaps over 8 s in 8 s and shorter gaps at real speed", () => {
    const t = compressTimeline([{ atMs: 500 }, { atMs: 2500 }, { atMs: 2600 }, { atMs: 62_600 }, { atMs: 62_600 }, { atMs: 65_000 }]);
    expect(t.playMs).toEqual([0, 500, 2500, 2600, 10_600, 10_600, 13_000]);
    expect(t.atMs).toEqual([0, 500, 2500, 2600, 62_600, 62_600, 65_000]);
    expect(t.durationMs).toBe(13_000);
    expect(toRecordedTime(t, 2550)).toBe(2550);
    expect(toRecordedTime(t, 3600)).toBe(10_100);
    expect(toRecordedTime(t, 10_600)).toBe(62_600);
    expect(toRecordedTime(t, 13_000)).toBe(65_000);
  });

  it("is monotonic, hits every frame's atMs at its playback time, and bounds a 90-minute session", () => {
    const rec = syntheticSession({ files: 60, frames: 600, durationMs: 90 * 60_000, seed: 3 });
    const t = compressTimeline(rec.frames);
    rec.frames.forEach((f, i) => expect(toRecordedTime(t, t.playMs[i + 1]!)).toBe(f.atMs));
    let prev = -1;
    for (let p = 0; p <= t.durationMs; p += 250) {
      const a = toRecordedTime(t, p);
      expect(a).toBeGreaterThanOrEqual(prev);
      prev = a;
    }
    for (let i = 1; i < t.playMs.length; i++) {
      const gap = t.playMs[i]! - t.playMs[i - 1]!;
      expect(gap).toBe(Math.min(MAX_GAP_MS, t.atMs[i]! - t.atMs[i - 1]!));
    }
    expect(rec.frames.at(-1)!.atMs).toBeGreaterThan(85 * 60_000);
    expect(t.durationMs).toBeLessThanOrEqual(599 * MAX_GAP_MS);
    expect(t.durationMs).toBeLessThanOrEqual(32 * 60_000);
    console.log(`synthetic 90 min, 600 frames: replay ${(t.durationMs / 60_000).toFixed(1)} min`);
  });
});

describe("compressed replay", () => {
  it("ends with the same WorldState and Chronicle as an uncompressed replay", () => {
    const rec = syntheticSession({ files: 30, frames: 60, durationMs: 3 * 60_000, seed: 11 });
    const fast = replay(rec, true);
    const slow = replay(rec, false, 250);
    expect(fast.applied).toBe(rec.frames.length);
    expect(fast.world!.chronicle.length).toBeGreaterThan(0);
    expect(fast).toEqual(slow);
    expect(fast).toEqual(advancePlayer(rec, startPlayer(), rec.frames.at(-1)!.atMs));
  }, 30_000);

  it("closes a Chronicle group inside a compressed gap, before the next frame plays", () => {
    const rec: Recording = {
      frames: [
        { atMs: 0, snapshot: snap(["src/a.ts"]) },
        { atMs: 1000, snapshot: snap(["src/a.ts", "src/b.ts"]) },
        { atMs: 60_000, snapshot: snap(["src/a.ts", "src/b.ts"], true) },
      ],
    };
    const t = compressTimeline(rec.frames);
    expect(t.durationMs).toBe(9000);
    let s = advancePlayer(rec, startPlayer(), 0);
    for (let p = 0; p < 8900; p += 100) s = advancePlayer(rec, s, toRecordedTime(t, p));
    expect(s.applied).toBe(2);
    const born = s.world!.chronicle.filter((e) => e.evidence.path === "src/b.ts");
    expect(born).toHaveLength(1);
    const live = advancePlayer(rec, advancePlayer(rec, startPlayer(), 1000), 59_999);
    expect(s.world!.chronicle).toEqual(live.world!.chronicle);
    expect(replay(rec, true)).toEqual(replay(rec, false));
  });
});
