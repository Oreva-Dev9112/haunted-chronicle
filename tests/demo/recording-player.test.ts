// Pure demo player (task 18.3).
// **Validates: Requirements 19.3, 19.4, 19.5**
import { describe, expect, it } from "vitest";
import type { Recording } from "@core/recording";
import type { Snapshot } from "@core/types";
import {
  advancePlayer,
  createPlayback,
  pausePlayback,
  playPlayback,
  playbackTime,
  recordingDurationMs,
  restartPlayback,
  startPlayer,
} from "../../src/demo/recordingPlayer";

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  projectName: "demo",
  files: [{ path: "src/a.ts" }, { path: "src/b.ts" }],
  omittedFileCount: 0,
  importEdges: [],
  tasks: [{ specName: "s", line: 3, text: "do it", done: true, optional: false }],
  testFailures: [],
  secretFindings: [],
  ...over,
});

const recording: Recording = {
  frames: [
    { atMs: 0, snapshot: snap() },
    { atMs: 1000, snapshot: snap(), signal: "prompt" },
    { atMs: 2000, snapshot: snap({ files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }] }) },
    { atMs: 9000, snapshot: snap({ files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }] }), signal: "finish" },
  ],
};

describe("recording player", () => {
  it("starts at the cozy start", () => {
    expect(startPlayer().world).toBeNull();
    const s = advancePlayer(recording, startPlayer(), 0);
    expect(s.applied).toBe(1);
    expect(s.world!.phase).toBe("cozy");
    expect(s.world!.citizens.map((c) => c.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("flips to cursed once on the prompt frame, stamped with the frame time", () => {
    const before = advancePlayer(recording, startPlayer(), 999);
    expect(before.world!.phase).toBe("cozy");
    const after = advancePlayer(recording, before, 1000);
    expect(after.world!.phase).toBe("cursed");
    const seq = after.world!.jinxSeq;
    expect(seq).not.toBeNull();
    const later = advancePlayer(recording, after, 9000);
    expect(later.world!.jinxSeq).toBe(seq);
  });

  it("writes Chronicle entries for real events once their group closes", () => {
    const open = advancePlayer(recording, startPlayer(), 2500);
    expect(open.world!.chronicle.some((e) => e.evidence.path === "src/c.ts")).toBe(false);
    const closed = advancePlayer(recording, open, 6000);
    expect(closed.world!.chronicle.some((e) => e.evidence.path === "src/c.ts")).toBe(true);
  });

  it("sets finished on the finish frame", () => {
    expect(advancePlayer(recording, startPlayer(), 8999).world!.finished).toBe(false);
    expect(advancePlayer(recording, startPlayer(), 9000).world!.finished).toBe(true);
  });

  it("applies frames in atMs order and gives the same world incrementally or in one go", () => {
    let s = startPlayer();
    for (const t of [0, 400, 1000, 1500, 2000, 5000, 9000]) s = advancePlayer(recording, s, t);
    expect(s).toEqual(advancePlayer(recording, startPlayer(), 9000));
    expect(advancePlayer(recording, startPlayer(), 1500).applied).toBe(2);
  });

  it("pause holds time, play resumes, restart resets to the start", () => {
    const d = recordingDurationMs(recording);
    expect(d).toBe(9000);
    let p = createPlayback(100);
    expect(playbackTime(p, 600, d)).toBe(500);
    p = pausePlayback(p, 600, d);
    expect(playbackTime(p, 5000, d)).toBe(500);
    p = playPlayback(p, 5000, d);
    expect(playbackTime(p, 5200, d)).toBe(700);
    expect(playbackTime(p, 999_999, d)).toBe(d);
    p = restartPlayback(p, 6000);
    expect(playbackTime(p, 6000, d)).toBe(0);
    expect(p.playing).toBe(true);
  });
});
