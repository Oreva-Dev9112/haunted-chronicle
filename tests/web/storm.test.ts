// Storm: lightning schedule and synthesized sound (task 17.7).
// **Validates: Requirements 7.10, 8.5, 18.1, 18.2**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOLT_FADE_FROM_MS, BOLT_MS, FLASH_EXPOSURE_MAX, FLASH_MAX, FLASH_PULSES, STORM_SEED, THUNDER_DELAY_MS,
  boltOpacityAt, boltPath, lightningFrame, maxFlashesInWindow, strikeTimeMs, strikeTimesUntil,
} from "../../src/web/scene/weather";
import { createStormAudio } from "../../src/web/audio/storm";
import { resetStormClock, startStormClock, stormActive, stormElapsedMs } from "../../src/web/state/storm";

const SEEDS = [STORM_SEED, 0, 1, 42, 0xdeadbeef, 123456789, 7, 99];

describe("lightning schedule", () => {
  it("strikes first 3-5 s after the storm starts, then every 15-30 s, deterministically", () => {
    for (const seed of SEEDS) {
      const times = strikeTimesUntil(seed, 10 * 60_000);
      expect(times[0]).toBeGreaterThanOrEqual(3000);
      expect(times[0]).toBeLessThanOrEqual(5000);
      for (let i = 1; i < times.length; i++) {
        const gap = times[i]! - times[i - 1]!;
        expect(gap).toBeGreaterThanOrEqual(15000);
        expect(gap).toBeLessThanOrEqual(30000);
      }
      expect(strikeTimesUntil(seed, 10 * 60_000)).toEqual(times);
    }
    expect(strikeTimeMs(1, 3)).not.toBe(strikeTimeMs(2, 3));
  });

  it("has at most 2 flashes per strike and never more than 3 flashes in any 1 s window", () => {
    expect(FLASH_PULSES.length).toBeLessThanOrEqual(2);
    for (const seed of SEEDS) expect(maxFlashesInWindow(seed, 30 * 60_000)).toBeLessThanOrEqual(3);
    // Sampled check of the rendered flash too: count off->on edges in every 1 s window.
    const first = strikeTimeMs(STORM_SEED, 0);
    const edges: number[] = [];
    let prev = 0;
    for (let t = 0; t < first + 60_000; t += 5) {
      const f = lightningFrame(STORM_SEED, t, true, false).flash;
      if (f > 0 && prev === 0) edges.push(t);
      prev = f;
    }
    expect(edges.length).toBeGreaterThan(0);
    for (const e of edges) expect(edges.filter((x) => x >= e && x < e + 1000).length).toBeLessThanOrEqual(3);
  });

  it("flashes two 120 ms cold pulses at about 0.7, capped below a white-out, and shows the bolt for 0.5 s", () => {
    const t = strikeTimeMs(STORM_SEED, 0);
    expect(FLASH_PULSES).toEqual([[0, 120], [240, 360]]);
    expect(lightningFrame(STORM_SEED, t + 40, true, false)).toMatchObject({ flash: FLASH_MAX, strike: 0 });
    expect(lightningFrame(STORM_SEED, t + 119, true, false).flash).toBe(FLASH_MAX);
    expect(lightningFrame(STORM_SEED, t + 180, true, false).flash).toBe(0);
    expect(lightningFrame(STORM_SEED, t + 300, true, false).flash).toBe(FLASH_MAX);
    expect(lightningFrame(STORM_SEED, t + 360, true, false).flash).toBe(0);
    expect(FLASH_MAX).toBeCloseTo(0.7);
    expect(FLASH_EXPOSURE_MAX).toBeLessThanOrEqual(1.25);
    expect(boltOpacityAt(0)).toBe(1);
    expect(boltOpacityAt(BOLT_FADE_FROM_MS - 1)).toBe(1);
    expect(boltOpacityAt(400)).toBeCloseTo(0.5);
    expect(BOLT_MS).toBe(500);
    expect(lightningFrame(STORM_SEED, t + 450, true, false).bolt).toBeGreaterThan(0);
    expect(lightningFrame(STORM_SEED, t + 500, true, false)).toEqual({ flash: 0, bolt: 0, strike: -1 });
    expect(lightningFrame(STORM_SEED, t - 1, true, false).strike).toBe(-1);
  });

  it("shows no flash or bolt in cozy, finished, reduced motion, or before the storm starts", () => {
    const t = strikeTimeMs(STORM_SEED, 0) + 40;
    expect(stormActive({ ambience: "day", finished: false })).toBe(false);
    expect(stormActive({ ambience: "night", finished: true })).toBe(false);
    expect(stormActive({ ambience: "night", finished: false })).toBe(true);
    expect(stormActive(null)).toBe(false);
    expect(lightningFrame(STORM_SEED, t, false, false).flash).toBe(0);
    expect(lightningFrame(STORM_SEED, t, true, true)).toEqual({ flash: 0, bolt: 0, strike: -1 });
    expect(lightningFrame(STORM_SEED, null, true, false).bolt).toBe(0);
  });

  it("draws a jagged bolt from the cloud down, different per strike", () => {
    const a = boltPath(STORM_SEED, 0), b = boltPath(STORM_SEED, 1);
    expect(a.trunk[0]![1]).toBe(1);
    expect(a.trunk.at(-1)![1]).toBeCloseTo(0);
    expect(a.trunk.every(([x]) => Math.abs(x) <= 0.35)).toBe(true);
    expect(a.branch.length).toBeGreaterThan(1);
    expect(a).not.toEqual(b);
    expect(boltPath(STORM_SEED, 0)).toEqual(a);
  });

  it("starts the storm clock once, at the first cursed moment", () => {
    resetStormClock();
    expect(stormElapsedMs(100)).toBeNull();
    startStormClock(500);
    startStormClock(9000);
    expect(stormElapsedMs(1500)).toBe(1000);
    resetStormClock();
  });
});

// ---- Fake Web Audio ----------------------------------------------------------------------------
class FakeParam {
  value = 0;
  events: [string, number, number][] = [];
  cancelScheduledValues(t: number) { this.events.push(["cancel", 0, t]); }
  setValueAtTime(v: number, t: number) { this.events.push(["set", v, t]); this.value = v; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(["linear", v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push(["exp", v, t]); }
}
class FakeNode {
  connected = new Set<FakeNode>();
  disconnects = 0;
  constructor(readonly kind: string, readonly ctx: FakeContext) { ctx.nodes.push(this); }
  connect<T>(n: T): T { this.connected.add(n as unknown as FakeNode); return n; }
  disconnect() { this.disconnects++; this.connected.clear(); }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeFilter extends FakeNode { type = ""; frequency = new FakeParam(); Q = new FakeParam(); }
class FakeSource extends FakeNode {
  buffer: unknown = null; loop = false; playbackRate = new FakeParam(); frequency = new FakeParam();
  startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t = 0) { this.startAt = t; }
  stop(t = 0) { this.stopAt = t; }
}
class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 50;
  state: "running" | "suspended" | "closed" = "suspended";
  destination = {} as unknown;
  resumes = 0;
  createGain() { return new FakeGain("gain", this); }
  createBiquadFilter() { return new FakeFilter("filter", this); }
  createBufferSource() { return new FakeSource("source", this); }
  createOscillator() { return new FakeSource("osc", this); }
  createBuffer(_c: number, length: number) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  resume() { this.resumes++; this.state = "running"; return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
  close() { this.state = "closed"; return Promise.resolve(); }
}
const sources = (ctx: FakeContext, kind = "source") => ctx.nodes.filter((n): n is FakeSource => n.kind === kind);

describe("storm audio", () => {
  let ctx: FakeContext;
  let factory: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
    factory = vi.fn(() => ctx as unknown as AudioContext);
  });
  afterEach(() => vi.useRealTimers());

  it("is off by default and creates no context or nodes until the toggle turns it on", () => {
    const audio = createStormAudio(factory);
    expect(audio.enabled).toBe(false);
    audio.setWindActive(true);
    audio.thunder(STORM_SEED, 0, 1);
    expect(factory).not.toHaveBeenCalled();
    audio.setEnabled(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(ctx.resumes).toBe(1);
    expect(audio.enabled).toBe(true);
  });

  it("schedules thunder about 1 s after a strike through a low lowpass with a long decay, and cleans up", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.thunder(STORM_SEED, 0, THUNDER_DELAY_MS / 1000);
    const [thunder] = sources(ctx);
    expect(thunder!.startAt).toBeCloseTo(ctx.currentTime + 1, 3);
    const filter = ctx.nodes.find((n): n is FakeFilter => n.kind === "filter")!;
    expect(filter.type).toBe("lowpass");
    // Task 23.17 made the thunder deeper: lowpass 80-200 Hz (was 150-400) and a 3.6-5.6 s decay (was 2-4).
    expect(filter.frequency.value).toBeGreaterThanOrEqual(80);
    expect(filter.frequency.value).toBeLessThanOrEqual(200);
    const decay = thunder!.stopAt! - thunder!.startAt!;
    expect(decay).toBeGreaterThanOrEqual(3.6);
    expect(decay).toBeLessThanOrEqual(5.8);
    thunder!.onended!();
    expect(thunder!.disconnects).toBe(1);
  });

  it("disconnects every thunder voice after it ends, over many strikes", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    for (let i = 0; i < 50; i++) audio.thunder(STORM_SEED, i, 1);
    const all = sources(ctx);
    expect(all).toHaveLength(150); // a main roll and two sub-rumbles per strike
    all.forEach((s) => s.onended!());
    const voiceNodes = ctx.nodes.slice(2); // everything but the master and bed gains
    expect(voiceNodes.every((n) => n.disconnects === 1)).toBe(true);
  });

  it("plays wind only while on and cursed, fading it out in cozy and on toggle off", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    expect(sources(ctx)).toHaveLength(0); // not cursed yet
    audio.setWindActive(true);
    const [wind] = sources(ctx);
    expect(wind!.loop).toBe(true);
    expect(sources(ctx, "osc")).toHaveLength(2); // gain and filter LFOs
    audio.setWindActive(false); // cozy or finished
    expect(wind!.stopAt).not.toBeNull();
    audio.setWindActive(true);
    const second = sources(ctx)[1]!;
    expect(second.stopAt).toBeNull();
    audio.setEnabled(false);
    expect(second.stopAt).not.toBeNull();
    const master = ctx.nodes[0] as FakeGain;
    expect(master.gain.events.at(-1)).toEqual(["linear", 0, expect.any(Number)]);
    vi.runAllTimers();
    expect(ctx.state).toBe("suspended");
    audio.thunder(STORM_SEED, 0, 1);
    expect(sources(ctx)).toHaveLength(2); // no thunder while off
  });

  it("does nothing and never throws without Web Audio", () => {
    const audio = createStormAudio(() => null);
    expect(() => {
      audio.setEnabled(true);
      audio.setWindActive(true);
      audio.thunder(STORM_SEED, 0, 1);
      audio.setEnabled(false);
      audio.dispose();
    }).not.toThrow();
    expect(audio.enabled).toBe(false);
    expect(() => createStormAudio().setEnabled(true)).not.toThrow(); // node env: no window
  });
});
