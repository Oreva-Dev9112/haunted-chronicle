import { stormRandom, thunderParams } from "../scene/weather";

/**
 * Synthesized storm sound (Web Audio only, no audio files): thunder as a lowpassed noise burst with
 * a long decay, and a quiet looping wind with a slow LFO on gain and filter frequency.
 *
 * Off by default. The AudioContext is created or resumed only from `setEnabled(true)`, which the
 * sound toggle calls inside its click handler (a user gesture). Without Web Audio (jsdom, old
 * browsers) every method is a no-op.
 */
export type AudioContextFactory = () => AudioContext | null;

export function defaultAudioContextFactory(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

const MASTER_FADE_SEC = 0.4;
const WIND_FADE_SEC = 1.5;
const WIND_LEVEL = 0.06;
const NOISE_SECONDS = 4;

export interface StormAudio {
  readonly enabled: boolean;
  /** Call from the toggle's click handler only. */
  setEnabled(on: boolean): void;
  /** Wind plays only while enabled and the cursed, unfinished view is active. */
  setWindActive(active: boolean): void;
  /** Schedules one thunder roll `delaySec` from now, if enabled. */
  thunder(seed: number, index: number, delaySec: number): void;
  dispose(): void;
}

/** Ramp a param from its current value to `to` over `sec` without a click. */
function ramp(param: AudioParam, to: number, now: number, sec: number): void {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(to, now + sec);
}

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Brown-ish noise (integrated white noise) for a deep rumble; deterministic.
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = stormRandom(0x5eed, i, 9) * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  return buffer;
}

export function createStormAudio(factory: AudioContextFactory = defaultAudioContextFactory): StormAudio {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let enabled = false;
  let windWanted = false;
  let wind: { source: AudioBufferSourceNode; gain: GainNode; nodes: AudioNode[]; lfos: OscillatorNode[] } | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const voices = new Set<AudioNode[]>();

  const ensure = (): boolean => {
    if (!ctx) {
      ctx = factory();
      if (!ctx) return false;
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      noise = noiseBuffer(ctx);
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return true;
  };

  const startWind = () => {
    if (!ctx || !master || !noise || wind) return;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 420;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    // Slow LFOs: gusts on the gain and a sweep on the filter.
    const gustLfo = ctx.createOscillator();
    gustLfo.frequency.value = 0.07;
    const gustDepth = ctx.createGain();
    gustDepth.gain.value = WIND_LEVEL * 0.5;
    const sweepLfo = ctx.createOscillator();
    sweepLfo.frequency.value = 0.045;
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 220;
    const swell = ctx.createGain();
    swell.gain.value = 1;
    gustLfo.connect(gustDepth).connect(swell.gain);
    sweepLfo.connect(sweepDepth).connect(filter.frequency);
    source.connect(filter).connect(swell).connect(gain).connect(master);
    source.start(now);
    gustLfo.start(now);
    sweepLfo.start(now);
    ramp(gain.gain, WIND_LEVEL, now, WIND_FADE_SEC);
    wind = { source, gain, nodes: [source, filter, swell, gain, gustLfo, gustDepth, sweepLfo, sweepDepth], lfos: [gustLfo, sweepLfo] };
  };

  const stopWind = (fadeSec: number) => {
    if (!ctx || !wind) return;
    const w = wind;
    wind = null;
    const now = ctx.currentTime;
    ramp(w.gain.gain, 0, now, fadeSec);
    const end = now + fadeSec + 0.05;
    w.source.stop(end);
    w.lfos.forEach((o) => o.stop(end));
    w.source.onended = () => w.nodes.forEach((n) => n.disconnect());
  };

  const syncWind = () => {
    if (enabled && windWanted) startWind();
    else stopWind(enabled ? WIND_FADE_SEC : MASTER_FADE_SEC);
  };

  return {
    get enabled() {
      return enabled;
    },
    setEnabled(on) {
      if (on === enabled) return;
      if (on && !ensure()) return;
      enabled = on;
      if (!ctx || !master) return;
      clearTimeout(stopTimer);
      ramp(master.gain, on ? 1 : 0, ctx.currentTime, MASTER_FADE_SEC);
      syncWind();
      if (!on) {
        const c = ctx;
        stopTimer = setTimeout(() => {
          if (!enabled && c.state === "running") void c.suspend().catch(() => undefined);
        }, MASTER_FADE_SEC * 1000 + 100);
      }
    },
    setWindActive(active) {
      windWanted = active;
      syncWind();
    },
    thunder(seed, index, delaySec) {
      if (!enabled || !ctx || !master || !noise) return;
      const p = thunderParams(seed, index);
      const start = ctx.currentTime + Math.max(0, delaySec);
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.playbackRate.value = 0.8 + stormRandom(seed, index, 8) * 0.3;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = p.cutoffHz;
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(p.gain, start + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, start + p.decaySec);
      source.connect(filter).connect(gain).connect(master);
      const nodes: AudioNode[] = [source, filter, gain];
      voices.add(nodes);
      source.onended = () => {
        nodes.forEach((n) => n.disconnect());
        voices.delete(nodes);
      };
      source.start(start);
      source.stop(start + p.decaySec + 0.1);
    },
    dispose() {
      clearTimeout(stopTimer);
      voices.forEach((nodes) => nodes.forEach((n) => n.disconnect()));
      voices.clear();
      if (wind) wind.nodes.forEach((n) => n.disconnect());
      wind = null;
      enabled = false;
      if (ctx) void ctx.close().catch(() => undefined);
      ctx = null;
      master = null;
    },
  };
}
