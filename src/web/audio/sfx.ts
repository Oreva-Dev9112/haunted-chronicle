import { zapAllowed } from "@core/voice";
import { assetUrl } from "../assets";
import type { StormAudio } from "./storm";

const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";

/** The browser cannot list a directory, so these zap files are tried; the ones that 404 are skipped. */
export const ZAP_CANDIDATES: readonly string[] = Array.from({ length: 8 }, (_, i) => `zap-${i + 1}`);
export const SCREAM_NAME = "scream";
export const ZAP_GAIN = 0.4;
export const RAIN_NAME = "rain";
export const THUNDER_NAME = "thunder";
export const SCREAM_GAIN = 0.7;

export const sfxUrl = (name: string, base: string = BASE_URL): string => assetUrl(`audio/sfx/${name}.mp3`, base);

export interface SfxPlayer {
  /** Fetch and decode the sfx files. Call when Sound is turned on (after `audio.setEnabled(true)`), never on page load. Idempotent. */
  preload(): void;
  /**
   * Play one random decoded zap, quietly, `delaySec` from now. With `nowMs` (page time) it is skipped when the last zap was
   * under ZAP_MIN_GAP_MS ago. Returns false (silently) when Sound is off, throttled, or no zap is decoded.
   */
  playZap(nowMs?: number | null, delaySec?: number, random?: () => number): boolean;
  /** Play the scream `delaySec` from now. Returns false (silently) when Sound is off or it is not decoded. */
  playScream(delaySec?: number): boolean;
  dispose(): void;
}

export type SfxFetcher = (url: string) => Promise<ArrayBuffer>;

const defaultFetcher: SfxFetcher = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`sfx ${url}: ${res.status}`);
  return res.arrayBuffer();
};

/** Plays short effects through the storm's bed gain (under the master), so they follow the Sound toggle, the pause fade and the voice ducking. */
export function createSfxPlayer(audio: StormAudio, fetcher: SfxFetcher = defaultFetcher, base: string = BASE_URL): SfxPlayer {
  const buffers = new Map<string, AudioBuffer>();
  let started = false;
  let disposed = false;
  let lastZapMs: number | null = null;

  const play = (buffer: AudioBuffer | undefined, level: number, delaySec = 0): boolean => {
    const host = audio.sfxHost();
    if (!host || !buffer || !audio.enabled || disposed) return false;
    try {
      const src = host.ctx.createBufferSource();
      const gain = host.ctx.createGain();
      gain.gain.value = level;
      src.buffer = buffer;
      src.connect(gain).connect(host.out);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
      };
      if (delaySec > 0) src.start(host.ctx.currentTime + delaySec);
      else src.start();
      return true;
    } catch {
      return false;
    }
  };

  return {
    preload() {
      const host = audio.sfxHost();
      if (!host || started || disposed) return;
      started = true;
      for (const name of [...ZAP_CANDIDATES, SCREAM_NAME, RAIN_NAME, THUNDER_NAME]) {
        void (async () => {
          try {
            const data = await fetcher(sfxUrl(name, base));
            const buffer = await host.ctx.decodeAudioData(data);
            if (disposed) return;
            if (name === RAIN_NAME || name === THUNDER_NAME) audio.setRecorded(name, buffer);
            else buffers.set(name, buffer);
          } catch {
            // A missing or undecodable file is skipped.
          }
        })();
      }
    },
    playZap(nowMs = null, delaySec = 0, random = Math.random) {
      if (nowMs !== null && !zapAllowed(lastZapMs, nowMs)) return false;
      const ready = ZAP_CANDIDATES.filter((n) => buffers.has(n));
      if (ready.length === 0) return false;
      const pick = ready[Math.min(ready.length - 1, Math.floor(random() * ready.length))];
      const ok = play(buffers.get(pick), ZAP_GAIN, delaySec);
      if (ok && nowMs !== null) lastZapMs = nowMs;
      return ok;
    },
    playScream(delaySec = 0) {
      return play(buffers.get(SCREAM_NAME), SCREAM_GAIN, delaySec);
    },
    dispose() {
      disposed = true;
      buffers.clear();
    },
  };
}
