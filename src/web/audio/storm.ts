import { stormRandom } from "../scene/weather";
import { deepThunder } from "../scene/strikes";
import { thunderRate } from "@core/voice";

/**
 * Synthesized storm sound (Web Audio only, no audio files): deep rolling thunder (a low, lowpassed noise
 * roll with a long decay and two delayed sub-rumbles, quieter the farther the strike) and a looping wind
 * whose gain and filter follow the wind gusts and the rain. The rain (rain.mp3, looped) and the thunder
 * (thunder.mp3) are recorded files, decoded with the other sfx and handed over by `setRecorded`; the
 * synthesized thunder is the fallback until thunder.mp3 is decoded, and the rain is silent until rain.mp3 is.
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
const RAIN_LEVEL = 0.35;
const RAIN_LOOP_TRIM_SEC = 0.05;
const THUNDER_FILE_GAIN = 0.6;
const RAIN_FADE_SEC = 1.2;
/** Smallest change in rain or wind that touches the audio params again. */
const INTENSITY_EPS = 0.02;
/** Fade to silence when the tab is hidden (seconds). */
const PAUSE_FADE_SEC = 0.15;

export type RecordedName = "rain" | "thunder";

export interface StormAudio {
  readonly enabled: boolean;
  /** Call from the toggle's click handler only. */
  setEnabled(on: boolean): void;
  /** Wind plays only while enabled and the cursed, unfinished view is active. */
  setWindActive(active: boolean): void;
  /**
   * Rain strength 0..1 and wind strength (windAt, about 0.6..1) while the storm is shown. The rain hiss
   * follows the rain and stops at 0; the wind gain and brightness follow the wind times the rain.
   * Cheap to call often: small changes are ignored.
   */
  setStormIntensity(rain: number, wind: number): void;
  /** Schedules one deep thunder roll `delaySec` from now, if enabled. `loudness` (0..1) falls with distance. */
  thunder(seed: number, index: number, delaySec: number, loudness?: number): void;
  /** Hands over a decoded recorded file (rain.mp3 or thunder.mp3). The rain loop starts at once if it is wanted. */
  setRecorded(name: RecordedName, buffer: AudioBuffer): void;
  /** Tolls one bell `delaySec` from now, if enabled (a file died, task 23.26). Nothing happens before the toggle turned sound on. */
  bell(delaySec?: number): void;
  /** The tab is hidden (true): fade to silence and suspend the context; false: resume, only if the user has it on. */
  setPaused(paused: boolean): void;
  /** The shared AudioContext and the master gain (the voice connects here), or null before Sound was first turned on. */
  voiceHost(): { ctx: AudioContext; out: AudioNode } | null;
  /** The shared AudioContext and the bed gain (rain, wind, thunder and short sfx, all ducked while the voice speaks), or null before Sound was first turned on. */
  sfxHost(): { ctx: AudioContext; out: AudioNode } | null;
  /** Lowers rain, wind and thunder a little (true) or restores them (false). Used while a voice line plays. */
  setDucked(ducked: boolean): void;
  dispose(): void;
}

/** Gain of the rain, wind and thunder bed while the Chronicler speaks. */
export const DUCK_LEVEL = 0.45;
const DUCK_FADE_SEC = 0.15;

/**
 * One bell toll: a few inharmonic sine partials (a hum below the strike note, then the minor-third and the higher
 * overtones of a cast bell), each with its own long exponential decay, the low ones the longest. [ratio, level].
 */
export const BELL_BASE_HZ = 196;
export const BELL_PARTIALS: readonly (readonly [number, number])[] = [
  [0.5, 0.45],
  [1, 1],
  [1.183, 0.55],
  [1.506, 0.32],
  [2, 0.3],
  [2.514, 0.16],
  [2.662, 0.14],
  [3.011, 0.09],
  [4.166, 0.05],
];
const BELL_LEVEL = 0.07;
/** Decay time (seconds) of the partial with this frequency ratio. */
export const bellDecaySec = (ratio: number): number => 7 / (1 + ratio * 0.9);

/** Ramp a param from its current value to `to` over `sec` without a click. */
function ramp(param: AudioParam, to: number, now: number, sec: number): void {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(to, now + sec);
}

/** Wind gain and filter centre for a rain strength and wind strength. Rises with both. */
export function windTargets(rain: number, wind: number): { gain: number; filterHz: number } {
  const r = Math.min(1, Math.max(0, rain));
  const w = Math.min(1.2, Math.max(0, wind));
  return { gain: WIND_LEVEL * (0.5 + 1.5 * w * (0.3 + 0.7 * r)), filterHz: 380 + 460 * w * r };
}
/** Rain loop gain for a rain strength: louder in heavier rain, 0 when the rain stops. */
export function rainTargets(rain: number): { gain: number } {
  const r = Math.min(1, Math.max(0, rain));
  return { gain: r > 0.005 ? RAIN_LEVEL * (0.25 + 0.75 * r) : 0 };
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
  let bed: GainNode | null = null;
  let ducked = false;
  let noise: AudioBuffer | null = null;
  let rainBuffer: AudioBuffer | null = null;
  let thunderBuffer: AudioBuffer | null = null;
  let enabled = false;
  let paused = false;
  let windWanted = false;
  let rainLevel = 0;
  let windLevel = 0.6;
  let applied = { rain: -1, wind: -1 };
  let wind: { source: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode; nodes: AudioNode[]; lfos: OscillatorNode[] } | null = null;
  let rain: { source: AudioBufferSourceNode; gain: GainNode; nodes: AudioNode[] } | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const voices = new Set<AudioNode[]>();

  const ensure = (): boolean => {
    if (!ctx) {
      ctx = factory();
      if (!ctx) return false;
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      bed = ctx.createGain();
      bed.gain.value = ducked ? DUCK_LEVEL : 1;
      bed.connect(master);
      noise = noiseBuffer(ctx);
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return true;
  };

  const startWind = () => {
    if (!ctx || !bed || !noise || wind) return;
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
    source.connect(filter).connect(swell).connect(gain).connect(bed);
    source.start(now);
    gustLfo.start(now);
    sweepLfo.start(now);
    const t = windTargets(rainLevel, windLevel);
    filter.frequency.value = t.filterHz;
    ramp(gain.gain, t.gain, now, WIND_FADE_SEC);
    wind = { source, gain, filter, nodes: [source, filter, swell, gain, gustLfo, gustDepth, sweepLfo, sweepDepth], lfos: [gustLfo, sweepLfo] };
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

  const startRain = () => {
    if (!ctx || !bed || !rainBuffer || rain) return;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = rainBuffer;
    source.loop = true;
    source.loopStart = RAIN_LOOP_TRIM_SEC;
    source.loopEnd = Math.max(RAIN_LOOP_TRIM_SEC, rainBuffer.duration - RAIN_LOOP_TRIM_SEC);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(bed);
    source.start(now);
    ramp(gain.gain, rainTargets(rainLevel).gain, now, RAIN_FADE_SEC);
    rain = { source, gain, nodes: [source, gain] };
  };

  const stopRain = (fadeSec: number) => {
    if (!ctx || !rain) return;
    const r = rain;
    rain = null;
    const now = ctx.currentTime;
    ramp(r.gain.gain, 0, now, fadeSec);
    r.source.stop(now + fadeSec + 0.05);
    r.source.onended = () => r.nodes.forEach((n) => n.disconnect());
  };

  /** Rain and wind follow the current levels: rain plays only while enabled, cursed and raining. */
  const syncRain = () => {
    if (!ctx) return;
    const now = ctx.currentTime;
    if (enabled && windWanted && rainLevel > 0.005) {
      startRain();
      if (rain) {
        const t = rainTargets(rainLevel);
        ramp(rain.gain.gain, t.gain, now, 0.5);
      }
    } else stopRain(enabled ? RAIN_FADE_SEC : MASTER_FADE_SEC);
    if (wind) {
      const t = windTargets(rainLevel, windLevel);
      ramp(wind.gain.gain, t.gain, now, 0.6);
      ramp(wind.filter.frequency, t.filterHz, now, 0.6);
    }
  };

  const syncWind = () => {
    if (enabled && windWanted) startWind();
    else stopWind(enabled ? WIND_FADE_SEC : MASTER_FADE_SEC);
    syncRain();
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
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (!ctx || !master) return;
      const c = ctx;
      clearTimeout(stopTimer);
      if (next) {
        ramp(master.gain, 0, c.currentTime, PAUSE_FADE_SEC);
        stopTimer = setTimeout(() => {
          if (paused && c.state === "running") void c.suspend().catch(() => undefined);
        }, PAUSE_FADE_SEC * 1000 + 50);
      } else if (enabled) {
        if (c.state === "suspended") void c.resume().catch(() => undefined);
        ramp(master.gain, 1, c.currentTime, MASTER_FADE_SEC);
      }
    },
    setWindActive(active) {
      windWanted = active;
      syncWind();
    },
    setStormIntensity(rainStrength, windStrength) {
      const r = Number.isFinite(rainStrength) ? Math.min(1, Math.max(0, rainStrength)) : 0;
      const w = Number.isFinite(windStrength) ? windStrength : 0.6;
      if (Math.abs(r - applied.rain) < INTENSITY_EPS && Math.abs(w - applied.wind) < INTENSITY_EPS && !(r === 0 && applied.rain !== 0)) return;
      applied = { rain: r, wind: w };
      rainLevel = r;
      windLevel = w;
      syncRain();
    },
    setRecorded(name, buffer) {
      if (name === "rain") {
        rainBuffer = buffer;
        syncRain();
      } else thunderBuffer = buffer;
    },
    thunder(seed, index, delaySec, loudness = 1) {
      if (!enabled || !ctx || !bed || !noise) return;
      const c = ctx;
      const out = bed;
      if (thunderBuffer) {
        const source = c.createBufferSource();
        source.buffer = thunderBuffer;
        source.playbackRate.value = thunderRate(seed, index);
        const gain = c.createGain();
        gain.gain.value = THUNDER_FILE_GAIN * Math.min(1, Math.max(0, loudness));
        source.connect(gain).connect(out);
        const nodes: AudioNode[] = [source, gain];
        voices.add(nodes);
        source.onended = () => {
          nodes.forEach((n) => n.disconnect());
          voices.delete(nodes);
        };
        source.start(c.currentTime + Math.max(0, delaySec));
        return;
      }
      const buffer = noise;
      const p = deepThunder(seed, index, loudness);
      const start = c.currentTime + Math.max(0, delaySec);
      // The main roll, then two quieter, lower sub-rumbles a little later.
      const voice = (at: number, cutoffHz: number, decaySec: number, peak: number, rate: number) => {
        const source = c.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        const filter = c.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = cutoffHz;
        filter.Q.value = 0.8;
        const gain = c.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(peak, at + 0.25);
        gain.gain.exponentialRampToValueAtTime(0.001, at + decaySec);
        source.connect(filter).connect(gain).connect(out);
        const nodes: AudioNode[] = [source, filter, gain];
        voices.add(nodes);
        source.onended = () => {
          nodes.forEach((n) => n.disconnect());
          voices.delete(nodes);
        };
        source.start(at);
        source.stop(at + decaySec + 0.1);
      };
      const rate = 0.7 + stormRandom(seed, index, 8) * 0.25;
      voice(start, p.cutoffHz, p.decaySec, p.gain, rate);
      for (const r of p.rumbles) voice(start + r.afterSec, p.cutoffHz * r.cutoff, p.decaySec * 0.8, p.gain * r.gain, rate * 0.85);
    },
    bell(delaySec = 0) {
      if (!enabled || !ctx || !master) return;
      const c = ctx;
      const out = master;
      const start = c.currentTime + Math.max(0, delaySec);
      for (const [ratio, level] of BELL_PARTIALS) {
        const decay = bellDecaySec(ratio);
        const osc = c.createOscillator();
        osc.type = "sine";
        osc.frequency.value = BELL_BASE_HZ * ratio;
        const gain = c.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(BELL_LEVEL * level, start + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + decay);
        osc.connect(gain).connect(out);
        const nodes: AudioNode[] = [osc, gain];
        voices.add(nodes);
        osc.onended = () => {
          nodes.forEach((n) => n.disconnect());
          voices.delete(nodes);
        };
        osc.start(start);
        osc.stop(start + decay + 0.05);
      }
    },
    voiceHost() {
      return ctx && master ? { ctx, out: master } : null;
    },
    sfxHost() {
      return ctx && bed ? { ctx, out: bed } : null;
    },
    setDucked(next) {
      ducked = next;
      if (ctx && bed) ramp(bed.gain, next ? DUCK_LEVEL : 1, ctx.currentTime, DUCK_FADE_SEC);
    },
    dispose() {
      clearTimeout(stopTimer);
      voices.forEach((nodes) => nodes.forEach((n) => n.disconnect()));
      voices.clear();
      if (wind) wind.nodes.forEach((n) => n.disconnect());
      wind = null;
      if (rain) rain.nodes.forEach((n) => n.disconnect());
      rain = null;
      enabled = false;
      if (ctx) void ctx.close().catch(() => undefined);
      ctx = null;
      master = null;
      bed = null;
    },
  };
}
