import { VOICE_LINES, type VoiceLineId } from "@core/voice";
import { assetUrl } from "../assets";
import { setPlayingVoice } from "../state/voice";
import type { StormAudio } from "./storm";

/** Follows Vite's `base`, like the model kit: `/audio/voice/<id>.mp3` live, `<DEMO_BASE>audio/voice/<id>.mp3` in the demo. */
const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
export const voiceUrl = (id: VoiceLineId, base: string = BASE_URL): string => assetUrl(`audio/voice/${id}.mp3`, base);

export interface VoicePlayer {
  /** Fetch and decode the eight lines. Call when Sound is turned on (after `audio.setEnabled(true)`), never on page load. Idempotent. */
  preload(): void;
  /** Play a line if none is playing and it is decoded. Returns true when it started. */
  play(id: VoiceLineId): boolean;
  /** Cut the current line (Sound turned off, curse lifted). Restores the ducked bed. */
  stop(): void;
  readonly playing: VoiceLineId | null;
  dispose(): void;
}

export type VoiceFetcher = (url: string) => Promise<ArrayBuffer>;

const defaultFetcher: VoiceFetcher = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`voice ${url}: ${res.status}`);
  return res.arrayBuffer();
};

/**
 * Plays the Chronicler's lines through the storm's AudioContext. One line at a time: requests made while one
 * plays are ignored. Rain, wind and thunder are ducked while a line plays and restored when it ends.
 */
export function createVoicePlayer(audio: StormAudio, fetcher: VoiceFetcher = defaultFetcher, base: string = BASE_URL): VoicePlayer {
  const buffers = new Map<VoiceLineId, AudioBuffer>();
  let loading = false;
  let loaded = false;
  let disposed = false;
  let playing: VoiceLineId | null = null;
  let source: AudioBufferSourceNode | null = null;

  const finish = () => {
    if (playing === null) return;
    playing = null;
    source = null;
    audio.setDucked(false);
    setPlayingVoice(null);
  };

  return {
    get playing() {
      return playing;
    },
    preload() {
      const host = audio.voiceHost();
      if (!host || loading || loaded || disposed) return;
      loading = true;
      void Promise.all(
        VOICE_LINES.map(async (line) => {
          try {
            const data = await fetcher(voiceUrl(line.id, base));
            const buffer = await host.ctx.decodeAudioData(data);
            if (!disposed) buffers.set(line.id, buffer);
          } catch {
            // A missing or undecodable file only silences that line.
          }
        }),
      ).then(() => {
        loading = false;
        loaded = true;
      });
    },
    play(id) {
      const host = audio.voiceHost();
      const buffer = buffers.get(id);
      if (!host || !buffer || playing !== null || !audio.enabled || disposed) return false;
      const src = host.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(host.out);
      src.onended = () => {
        src.disconnect();
        if (source === src) finish();
      };
      source = src;
      playing = id;
      audio.setDucked(true);
      setPlayingVoice(id);
      try {
        src.start();
      } catch {
        finish();
        return false;
      }
      return true;
    },
    stop() {
      const s = source;
      if (!s) return;
      finish();
      try {
        s.stop();
      } catch {
        // already stopped
      }
      s.disconnect();
    },
    dispose() {
      this.stop();
      disposed = true;
      buffers.clear();
    },
  };
}
