import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { THUNDER_RATE_MAX, THUNDER_RATE_MIN, thunderRate } from "../../src/core/voice";
import { createSfxPlayer, SCREAM_GAIN, ZAP_GAIN } from "../../src/web/audio/sfx";
import { createStormAudio, DUCK_LEVEL, rainTargets } from "../../src/web/audio/storm";

class FakeParam {
  value = 0;
  ramps: number[] = [];
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.ramps.push(v); }
  exponentialRampToValueAtTime() {}
}
class FakeNode {
  connected: unknown[] = [];
  constructor(readonly kind: string, readonly ctx: FakeContext) { ctx.nodes.push(this); }
  connect<T>(n: T): T { this.connected.push(n); return n; }
  disconnect() {}
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeFilter extends FakeNode { type = ""; frequency = new FakeParam(); Q = new FakeParam(); }
class FakeSource extends FakeNode {
  buffer: unknown = null; loop = false; loopStart = 0; loopEnd = 0;
  playbackRate = new FakeParam(); frequency = new FakeParam();
  starts = 0; onended: (() => void) | null = null;
  start() { this.starts++; }
  stop() {}
}
class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 50;
  state = "suspended";
  destination = {} as unknown;
  createGain() { return new FakeGain("gain", this); }
  createBiquadFilter() { return new FakeFilter("filter", this); }
  createBufferSource() { return new FakeSource("source", this); }
  createOscillator() { return new FakeSource("osc", this); }
  createBuffer(_c: number, length: number) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  decodeAudioData(d: ArrayBuffer) { return Promise.resolve({ length: d.byteLength } as unknown as AudioBuffer); }
  resume() { this.state = "running"; return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
  close() { this.state = "closed"; return Promise.resolve(); }
}

const setup = (on = true) => {
  const ctx = new FakeContext();
  const audio = createStormAudio(() => ctx as unknown as AudioContext);
  audio.setEnabled(true); // creates the context, master and bed
  const bed = audio.sfxHost()!.out;
  if (!on) audio.setEnabled(false);
  return { ctx, audio, bed };
};
const sourcesWith = (ctx: FakeContext, buf: unknown) =>
  ctx.nodes.filter((n): n is FakeSource => n.kind === "source" && (n as FakeSource).buffer === buf);
const totalStarts = (ctx: FakeContext) =>
  ctx.nodes.filter((n): n is FakeSource => n.kind === "source").reduce((s, n) => s + n.starts, 0);

describe("recorded rain (28.8)", () => {
  // Feature: haunted-chronicle, Property 28: The rain gain is 0.35 * (0.25 + 0.75 * r), 0 when the rain stops
  it("gain values and loop points (>= 100 runs)", () => {
    // **Validates: Requirements 28.8**
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1, noNaN: true }), fc.double({ min: 1, max: 600, noNaN: true }), (r, duration) => {
        expect(rainTargets(r).gain).toBeCloseTo(0.35 * (0.25 + 0.75 * r), 9);
        const { ctx, audio } = setup();
        const buf = { duration } as unknown as AudioBuffer;
        audio.setWindActive(true);
        audio.setStormIntensity(r, 0.8);
        audio.setRecorded("rain", buf);
        const [src] = sourcesWith(ctx, buf);
        expect(src!.loopStart).toBe(0.05);
        expect(src!.loopEnd).toBeCloseTo(Math.max(0.05, duration - 0.05), 9);
        const gain = src!.connected[0] as FakeGain;
        expect(gain.gain.ramps.at(-1)).toBeCloseTo(0.35 * (0.25 + 0.75 * r), 9);
      }),
      { numRuns: 100 },
    );
  });
  it("is 0 when the rain stops", () => {
    expect(rainTargets(0).gain).toBe(0);
    const { ctx, audio } = setup();
    const buf = { duration: 20 } as unknown as AudioBuffer;
    audio.setWindActive(true);
    audio.setStormIntensity(0.6, 0.8);
    audio.setRecorded("rain", buf);
    const [src] = sourcesWith(ctx, buf);
    const gain = src!.connected[0] as FakeGain;
    audio.setStormIntensity(0, 0.8);
    expect(gain.gain.ramps.at(-1)).toBe(0);
  });
});

describe("recorded thunder (28.9, 28.10)", () => {
  // Feature: haunted-chronicle, Property 30: thunderRate is deterministic and within [0.88, 1.08]
  it("thunderRate is deterministic, bounded, and varies (>= 100 runs)", () => {
    // **Validates: Requirements 28.9**
    fc.assert(
      fc.property(fc.integer({ min: -2_000_000_000, max: 2_000_000_000 }), fc.integer({ min: 0, max: 100_000 }), (seed, index) => {
        const a = thunderRate(seed, index);
        expect(thunderRate(seed, index)).toBe(a);
        expect(a).toBeGreaterThanOrEqual(THUNDER_RATE_MIN);
        expect(a).toBeLessThanOrEqual(THUNDER_RATE_MAX);
      }),
      { numRuns: 200 },
    );
    const byIndex = new Set(Array.from({ length: 30 }, (_, i) => thunderRate(7, i)));
    const bySeed = new Set(Array.from({ length: 30 }, (_, s) => thunderRate(s, 3)));
    expect(byIndex.size).toBeGreaterThan(10);
    expect(bySeed.size).toBeGreaterThan(10);
  });

  // Feature: haunted-chronicle, Property 31: The recorded thunder gain is 0.6 * loudness, through the bed gain
  it("plays the decoded thunder at 0.6 * loudness and thunderRate, through the bed (>= 100 runs)", () => {
    // **Validates: Requirements 28.9, 28.10**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 1000 }), fc.double({ min: 0, max: 1, noNaN: true }), (seed, index, loud) => {
        const { ctx, audio, bed } = setup();
        const buf = { duration: 9 } as unknown as AudioBuffer;
        audio.setRecorded("thunder", buf);
        audio.thunder(seed, index, 0.5, loud);
        const [src] = sourcesWith(ctx, buf);
        expect(src!.starts).toBe(1);
        expect(src!.playbackRate.value).toBe(thunderRate(seed, index));
        const gain = src!.connected[0] as FakeGain;
        expect(gain.gain.value).toBeCloseTo(0.6 * loud, 9);
        expect(gain.connected).toContain(bed);
      }),
      { numRuns: 100 },
    );
  });

  it("falls back to the synthesized thunder until thunder.mp3 is decoded", () => {
    const { ctx, audio } = setup();
    const buf = { duration: 9 } as unknown as AudioBuffer;
    audio.thunder(1, 2, 0, 1);
    expect(sourcesWith(ctx, buf)).toHaveLength(0);
    const synth = ctx.nodes.filter((n): n is FakeSource => n instanceof FakeSource && n.starts > 0);
    expect(synth.length).toBeGreaterThan(0);
    expect(ctx.nodes.some((n) => n.kind === "filter")).toBe(true);
    const before = synth.length;
    audio.setRecorded("thunder", buf);
    audio.thunder(1, 3, 0, 1);
    expect(sourcesWith(ctx, buf)).toHaveLength(1);
    expect(ctx.nodes.filter((n): n is FakeSource => n instanceof FakeSource && n.starts > 0)).toHaveLength(before + 1);
  });
});

describe("nothing plays with Sound off (28.7)", () => {
  it("rain loop, thunder, zap and scream are silent", async () => {
    vi.useFakeTimers();
    try {
      const { ctx, audio } = setup(true);
      const player = createSfxPlayer(audio, async () => new ArrayBuffer(8), "/");
      player.preload();
      for (let i = 0; i < 3; i++) await new Promise<void>((r) => { setTimeout(r, 0); vi.advanceTimersByTime(1); });
      audio.setEnabled(false);
      const before = totalStarts(ctx);
      const rainBuf = { duration: 20 } as unknown as AudioBuffer;
      audio.setWindActive(true);
      audio.setStormIntensity(1, 1);
      audio.setRecorded("rain", rainBuf);
      audio.thunder(1, 1, 0, 1);
      expect(player.playZap(5000)).toBe(false);
      expect(player.playScream()).toBe(false);
      expect(sourcesWith(ctx, rainBuf).every((s) => s.starts === 0)).toBe(true);
      expect(totalStarts(ctx)).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ducking and sfx gains (28.10, 28.5)", () => {
  it("rain and thunder connect to the bed gain, which setDucked lowers and restores", () => {
    const { ctx, audio, bed } = setup();
    const rainBuf = { duration: 20 } as unknown as AudioBuffer;
    const thunderBuf = { duration: 9 } as unknown as AudioBuffer;
    audio.setWindActive(true);
    audio.setStormIntensity(0.7, 0.8);
    audio.setRecorded("rain", rainBuf);
    audio.setRecorded("thunder", thunderBuf);
    audio.thunder(4, 1, 0, 1);
    const rainGain = sourcesWith(ctx, rainBuf)[0]!.connected[0] as FakeGain;
    const thunderGain = sourcesWith(ctx, thunderBuf)[0]!.connected[0] as FakeGain;
    expect(rainGain.connected).toContain(bed);
    expect(thunderGain.connected).toContain(bed);
    expect(bed).not.toBe(audio.voiceHost()!.out);
    const bedGain = (bed as unknown as FakeGain).gain;
    audio.setDucked(true);
    expect(bedGain.ramps.at(-1)).toBe(DUCK_LEVEL);
    audio.setDucked(false);
    expect(bedGain.ramps.at(-1)).toBe(1);
  });

  it("zap plays at 0.4 and the scream at 0.7", async () => {
    vi.useFakeTimers();
    try {
      const { ctx, audio } = setup();
      const player = createSfxPlayer(audio, async () => new ArrayBuffer(8), "/");
      player.preload();
      for (let i = 0; i < 3; i++) await new Promise<void>((r) => { setTimeout(r, 0); vi.advanceTimersByTime(1); });
      expect(ZAP_GAIN).toBe(0.4);
      expect(SCREAM_GAIN).toBe(0.7);
      const gainsAfter = () => ctx.nodes.filter((n): n is FakeGain => n.kind === "gain").map((g) => g.gain.value);
      const n0 = gainsAfter().length;
      expect(player.playZap(5000, 0, () => 0)).toBe(true);
      expect(gainsAfter().slice(n0)).toEqual([0.4]);
      expect(player.playScream()).toBe(true);
      expect(gainsAfter().slice(n0)).toEqual([0.4, 0.7]);
    } finally {
      vi.useRealTimers();
    }
  });
});
