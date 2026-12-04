// Fitting the demo replay to about 3 minutes (task 23.8).
// **Validates: Requirements 19.3, 19.4**
import { describe, expect, it } from "vitest";
import type { Recording } from "@core/recording";
import {
  FIT,
  MAX_GAP_MS,
  advancePlayer,
  compressTimeline,
  fitTimeline,
  formatClock,
  framesDue,
  startPlayer,
  toPlaybackTime,
  toRecordedTime,
  type PlayerState,
  type Timeline,
} from "../../src/demo/recordingPlayer";
import { syntheticSession } from "./synthetic-session";

const frameGaps = (t: Timeline) => t.playMs.slice(2).map((p, i) => p - t.playMs[i + 1]!);

/** Ticks playback every `tickMs`, as DemoApp does. */
function replay(rec: Recording, t: Timeline, tickMs = 100): PlayerState {
  let s = advancePlayer(rec, startPlayer(), 0, framesDue(t, 0));
  for (let p = 0; p < t.durationMs + tickMs; p += tickMs) {
    const q = Math.min(p, t.durationMs);
    s = advancePlayer(rec, s, toRecordedTime(t, q), framesDue(t, q));
  }
  return s;
}

describe("fitTimeline", () => {
  it("fits the synthetic 90-minute, 600-frame session to about 3 minutes", () => {
    const rec = syntheticSession({ files: 60, frames: 600, durationMs: 90 * 60_000, seed: 3 });
    const capped = compressTimeline(rec.frames);
    const t = fitTimeline(rec.frames);
    expect(Math.abs(t.durationMs - FIT.targetMs)).toBeLessThan(1000);
    for (const g of frameGaps(t)) expect(g).toBeGreaterThanOrEqual(FIT.minFrameMs - 1e-9);
    // The 8 s cap applies before scaling: equal capped gaps get equal playback gaps.
    const cappedGaps = frameGaps(capped);
    expect(Math.max(...cappedGaps)).toBe(MAX_GAP_MS);
    const atCap = frameGaps(t).filter((_, i) => cappedGaps[i] === MAX_GAP_MS);
    expect(new Set(atCap.map((g) => g.toFixed(6))).size).toBe(1);
    // Monotonic, hits every frame, and the inverse mapping round-trips.
    rec.frames.forEach((f, i) => expect(toRecordedTime(t, t.playMs[i + 1]!)).toBe(f.atMs));
    let prev = -1;
    for (let p = 0; p <= t.durationMs; p += 97) {
      const a = toRecordedTime(t, p);
      expect(a).toBeGreaterThanOrEqual(prev);
      expect(toRecordedTime(t, toPlaybackTime(t, a))).toBeCloseTo(a, 6);
      prev = a;
    }
    console.log(`synthetic 90 min, 600 frames: replay ${(capped.durationMs / 1000).toFixed(1)} s capped, ${(t.durationMs / 1000).toFixed(1)} s fitted`);
  });

  it("lets the 0.3 s minimum win over the target, and does not stretch a short recording", () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ atMs: i * 50 }));
    const t = fitTimeline(many);
    expect(t.durationMs).toBeCloseTo(1000 * 300, 6);
    const short = [{ atMs: 0 }, { atMs: 100 }, { atMs: 5000 }, { atMs: 6000 }];
    expect(fitTimeline(short).playMs).toEqual([0, 0, 300, 5200, 6200]);
  });

  it("formats m:ss", () => {
    expect([0, 999, 61_000, 180_000, 600_500].map(formatClock)).toEqual(["0:00", "0:00", "1:01", "3:00", "10:00"]);
  });
});

describe("fitted replay", () => {
  it("ends with the same WorldState and Chronicle as an uncompressed replay", () => {
    const rec = syntheticSession({ files: 30, frames: 60, durationMs: 20 * 60_000, seed: 11 });
    const t = fitTimeline(rec.frames, { ...FIT, targetMs: 30_000 });
    expect(t.durationMs).toBeCloseTo(30_000, 3);
    const fast = replay(rec, t);
    expect(fast.applied).toBe(rec.frames.length);
    expect(fast.world!.chronicle.length).toBeGreaterThan(0);
    expect(fast).toEqual(advancePlayer(rec, startPlayer(), rec.frames.at(-1)!.atMs));
  }, 30_000);

  it("shows frames that share one atMs one after another", () => {
    const base = syntheticSession({ files: 5, frames: 3, durationMs: 0, seed: 2 });
    const rec: Recording = { frames: base.frames.map((f) => ({ ...f, atMs: 0 })) };
    const t = fitTimeline(rec.frames);
    expect(t.playMs).toEqual([0, 0, 300, 600]);
    expect(framesDue(t, 0)).toBe(1);
    expect(advancePlayer(rec, startPlayer(), toRecordedTime(t, 299), framesDue(t, 299)).applied).toBe(1);
    expect(advancePlayer(rec, startPlayer(), toRecordedTime(t, 300), framesDue(t, 300)).applied).toBe(2);
  });
});
