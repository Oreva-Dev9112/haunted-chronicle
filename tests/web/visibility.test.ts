// Task 23.20: hidden-tab pause helpers.
import { describe, expect, it } from "vitest";
import { MAX_FRAME_DELTA_MS, PageClock, applyPageHidden, clampFrameDelta, onPageHidden, pageClock, visibilityFrameloop } from "../../src/web/state/visibility";
import { StormDirector } from "../../src/web/scene/strikes";
import { createStormAudio } from "../../src/web/audio/storm";

describe("visibility helpers", () => {
  it("renders nothing while hidden and always while visible", () => {
    expect(visibilityFrameloop(true)).toBe("never");
    expect(visibilityFrameloop(false)).toBe("always");
  });
  it("clamps the frame delta to 100 ms and never returns a negative or NaN step", () => {
    expect(MAX_FRAME_DELTA_MS).toBe(100);
    expect(clampFrameDelta(16)).toBe(16);
    expect(clampFrameDelta(60000)).toBe(100);
    expect(clampFrameDelta(-5)).toBe(0);
    expect(clampFrameDelta(NaN)).toBe(0);
  });
  it("the page clock stops while hidden and resumes without a jump", () => {
    const c = new PageClock();
    expect(c.now(1000)).toBe(1000);
    c.setHidden(true, 2000);
    expect(c.now(50000)).toBe(2000);
    c.setHidden(false, 62000);
    expect(c.now(62000)).toBe(2000);
    expect(c.now(62500)).toBe(2500);
    expect(c.totalPausedMs).toBe(60000);
    c.setHidden(false, 70000);
    expect(c.totalPausedMs).toBe(60000);
  });
  it("tells listeners when the tab hides and shows", () => {
    const seen: boolean[] = [];
    const off = onPageHidden((h) => seen.push(h));
    applyPageHidden(true, 100);
    applyPageHidden(true, 150);
    applyPageHidden(false, 400);
    off();
    applyPageHidden(true, 500);
    applyPageHidden(false, 600);
    expect(seen).toEqual([true, false]);
    expect(pageClock.hidden).toBe(false);
  });
  it("the strike schedule does not fire a backlog after a long pause", () => {
    const d = new StormDirector(7);
    // A minute of storm time passes without a tick (a hidden tab that was not frozen): re-seeding pushes the next strike out.
    d.idle(60000);
    const fired: number[] = [];
    for (let t = 60000; t < 60000 + 3000; t += 100) if (d.tick(t, 0.5, 20)) fired.push(t);
    expect(fired).toEqual([]);
    // And without the re-seed a single tick fires at most one strike, never one per missed interval.
    const d2 = new StormDirector(7);
    let count = 0;
    for (let t = 60000; t < 60300; t += 100) if (d2.tick(t, 0.5, 20)) count++;
    expect(count).toBeLessThanOrEqual(1);
  });
});

describe("storm sound while the tab is hidden", () => {
  it("fades to silence and suspends, then resumes only if the user had it on", () => {
    const log: string[] = [];
    const param = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime(v: number) { log.push(`ramp ${v}`); }, exponentialRampToValueAtTime() {} });
    const ctx = {
      state: "running",
      currentTime: 0,
      destination: {},
      sampleRate: 8000,
      createGain: () => ({ gain: param(), connect: (n: unknown) => n, disconnect() {} }),
      createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
      createBufferSource: () => ({ connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {}, playbackRate: param() }),
      createBiquadFilter: () => ({ frequency: param(), Q: param(), connect: (n: unknown) => n, disconnect() {} }),
      createOscillator: () => ({ frequency: param(), connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {} }),
      resume: async () => { log.push("resume"); ctx.state = "running"; },
      suspend: async () => { log.push("suspend"); ctx.state = "suspended"; },
    };
    const audio = createStormAudio(() => ctx as never);
    audio.setEnabled(true);
    log.length = 0;
    audio.setPaused(true);
    expect(log).toContain("ramp 0");
    audio.setPaused(false);
    expect(log).toContain("ramp 1");
    // Off: a resume does not turn the sound on.
    const quiet = createStormAudio(() => ctx as never);
    log.length = 0;
    quiet.setPaused(true);
    quiet.setPaused(false);
    expect(log).not.toContain("ramp 1");
  });
});
