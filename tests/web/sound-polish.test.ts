import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSfxPlayer, ZAP_CANDIDATES } from "../../src/web/audio/sfx";
import { createStormAudio, rainTargets } from "../../src/web/audio/storm";
import { beginJinxIntro, resetJinxIntro, takeJinxScream } from "../../src/web/state/jinxIntro";

class FakeParam {
  value = 0;
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime() {}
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
  buffer: unknown = null; loop = false; playbackRate = new FakeParam(); frequency = new FakeParam();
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

const flush = () => new Promise<void>((r) => { setTimeout(r, 0); vi.advanceTimersByTime(1); });

describe("recorded rain gain (28.8)", () => {
  // Feature: haunted-chronicle, Property 28: The rain gain is 0.35 * (0.25 + 0.75 * r) for a rain strength r in (0, 1]
  it("gain follows 0.35 * (0.25 + 0.75 * r) (>= 100 runs)", () => {
    // **Validates: Requirements 28.8**
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1, noNaN: true }), (r) => {
        expect(rainTargets(r).gain).toBeCloseTo(0.35 * (0.25 + 0.75 * r), 9);
      }),
      { numRuns: 150 },
    );
  });
  it("peaks at 0.35 in full rain and is silent at 0", () => {
    expect(rainTargets(1).gain).toBeCloseTo(0.35, 9);
    expect(rainTargets(0).gain).toBe(0);
  });
  describe("rain loop on the audio graph", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it("loops the recorded rain between 0.05 s and duration - 0.05 s with no filters of its own", () => {
      const ctx = new FakeContext();
      const audio = createStormAudio(() => ctx as unknown as AudioContext);
      const buf = { duration: 24 } as unknown as AudioBuffer;
      audio.setEnabled(true);
      audio.setWindActive(true);
      audio.setStormIntensity(0.5, 0.8);
      const before = ctx.nodes.filter((n) => n.kind === "source" && (n as FakeSource).loop).length;
      audio.setRecorded("rain", buf);
      const rain = ctx.nodes.filter((n): n is FakeSource => n.kind === "source" && (n as FakeSource).buffer === buf);
      expect(before).toBe(1); // wind only until the file is decoded
      expect(rain).toHaveLength(1);
      expect(rain[0]!.loop).toBe(true);
      expect((rain[0] as unknown as { loopStart: number }).loopStart).toBe(0.05);
      expect((rain[0] as unknown as { loopEnd: number }).loopEnd).toBeCloseTo(23.95, 9);
    });
  });
});
describe("the scream belongs to the real JINX (28.4)", () => {
  beforeEach(() => resetJinxIntro());
  afterEach(() => resetJinxIntro());

  it("is never pending on a loaded cursed village or a Preview switch", () => {
    expect(takeJinxScream()).toBe(false);
  });

  it("is pending after a real JINX and is taken exactly once", () => {
    beginJinxIntro(1000);
    expect(takeJinxScream()).toBe(true);
    expect(takeJinxScream()).toBe(false);
  });

  // Feature: haunted-chronicle, Property 29: The scream is taken once per real JINX, whatever the number of thunders
  it("is true for the first thunder after each JINX only (>= 100 runs)", () => {
    // **Validates: Requirements 28.4**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 1, max: 10 }), (at, thunders) => {
        resetJinxIntro();
        beginJinxIntro(at);
        const results = Array.from({ length: thunders }, () => takeJinxScream());
        expect(results[0]).toBe(true);
        expect(results.slice(1).every((x) => !x)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});

describe("sfx are quiet with Sound off and play through the bed gain (28.2, 28.5)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ready = async (enabled: boolean) => {
    const ctx = new FakeContext();
    const audio = createStormAudio(() => ctx as unknown as AudioContext);
    audio.setEnabled(true); // creates the context and the bed
    const player = createSfxPlayer(audio, async () => new ArrayBuffer(8), "/");
    player.preload();
    await flush();
    await flush();
    if (!enabled) audio.setEnabled(false);
    return { ctx, audio, player };
  };

  it("plays a zap and the scream through the bed gain, not the master", async () => {
    const { ctx, audio, player } = await ready(true);
    const host = audio.sfxHost()!;
    expect(host.out).not.toBe(audio.voiceHost()!.out);
    const before = ctx.nodes.length;
    expect(player.playZap(5000)).toBe(true);
    expect(player.playScream()).toBe(true);
    const sfxGains = ctx.nodes.slice(before).filter((n): n is FakeGain => n.kind === "gain");
    expect(sfxGains).toHaveLength(2);
    expect(sfxGains.every((g) => g.connected.includes(host.out))).toBe(true);
  });

  it("throttles zaps with the page time but not the scream", async () => {
    const { player } = await ready(true);
    expect(player.playZap(1000)).toBe(true);
    expect(player.playZap(2000)).toBe(false);
    expect(player.playZap(2500)).toBe(true);
    expect(player.playScream()).toBe(true);
  });

  it("plays nothing with Sound off", async () => {
    const { ctx, player } = await ready(false);
    const sources = () => ctx.nodes.filter((n): n is FakeSource => n.kind === "source").reduce((s, n) => s + n.starts, 0);
    const before = sources();
    expect(player.playZap(5000)).toBe(false);
    expect(player.playScream()).toBe(false);
    expect(sources()).toBe(before);
  });

  it("skips files that are not decoded yet, without throwing", () => {
    const ctx = new FakeContext();
    const audio = createStormAudio(() => ctx as unknown as AudioContext);
    audio.setEnabled(true);
    const player = createSfxPlayer(audio, () => new Promise<ArrayBuffer>(() => {}), "/");
    player.preload();
    expect(ZAP_CANDIDATES.length).toBeGreaterThan(0);
    expect(player.playZap(5000)).toBe(false);
    expect(player.playScream()).toBe(false);
  });
});
