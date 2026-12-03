// The Chronicler's voice: line catalogue, group selection and gating (req 27.2, 27.3, 27.5, 27.6).
// Pure: randomness is injected as `rand`, a function returning a number in [0, 1).
import type { ViewMode } from "./view";

export type VoiceGroup = "sick" | "scared" | "tombstone" | "secret";

export type VoiceLineId =
  | "sick-1"
  | "sick-2"
  | "sick-3"
  | "scared-1"
  | "scared-2"
  | "scared-3"
  | "tombstone"
  | "secret";

export interface VoiceLine {
  readonly id: VoiceLineId;
  readonly group: VoiceGroup;
  /** The exact spoken words, shown as `The Chronicler: "<caption>"`. */
  readonly caption: string;
}

export const VOICE_LINES: readonly VoiceLine[] = [
  { id: "sick-1", group: "sick", caption: "This one is mine." },
  { id: "sick-2", group: "sick", caption: "Mine… already mine." },
  { id: "sick-3", group: "sick", caption: "Listen… it burns." },
  { id: "scared-1", group: "scared", caption: "Soon…" },
  { id: "scared-2", group: "scared", caption: "Not yet. Soon." },
  { id: "scared-3", group: "scared", caption: "I can wait." },
  { id: "tombstone", group: "tombstone", caption: "Dead… but not forgotten." },
  { id: "secret", group: "secret", caption: "I never say their names." },
];

/** What the user clicked. */
export type VoiceTarget =
  | { kind: "citizen"; sick: boolean }
  | { kind: "tombstone" }
  | { kind: "secretGrave" };

export function voiceGroupFor(target: VoiceTarget): VoiceGroup {
  switch (target.kind) {
    case "citizen":
      return target.sick ? "sick" : "scared";
    case "tombstone":
      return "tombstone";
    case "secretGrave":
      return "secret";
  }
}

export function voiceLinesIn(group: VoiceGroup): readonly VoiceLine[] {
  return VOICE_LINES.filter((l) => l.group === group);
}

export function voiceLineById(id: VoiceLineId): VoiceLine {
  const line = VOICE_LINES.find((l) => l.id === id);
  if (!line) throw new Error(`Unknown voice line: ${id}`);
  return line;
}

/**
 * Choose a line of `group` at random, never the one in `lastId` when the group has
 * another line. `lastId` is the previous line played in this group (or null).
 */
export function pickLine(group: VoiceGroup, lastId: VoiceLineId | null, rand: () => number): VoiceLine {
  const all = voiceLinesIn(group);
  const choices = all.length > 1 ? all.filter((l) => l.id !== lastId) : all;
  const r = Math.min(Math.max(rand(), 0), 0.999999999);
  return choices[Math.floor(r * choices.length)]!;
}

/** Voice plays only in Cursed, while not finished, with Sound on. */
export function voiceAllowed(s: { viewMode: ViewMode; finished: boolean; soundOn: boolean }): boolean {
  return s.viewMode === "cursed" && !s.finished && s.soundOn;
}

/** Least time between two zap sounds (ms, req 28.3). */
export const ZAP_MIN_GAP_MS = 1500;

/** A zap may play if none played yet (`lastMs` null) or at least ZAP_MIN_GAP_MS passed since the last. Time is injected. */
export function zapAllowed(lastMs: number | null, nowMs: number): boolean {
  return lastMs === null || nowMs - lastMs >= ZAP_MIN_GAP_MS;
}

/** The scream plays once, with the first thunder of a real JINX, and only with Sound on (req 28.4, 28.7). */
export function screamOnJinx(s: { realJinx: boolean; soundOn: boolean }): boolean {
  return s.realJinx && s.soundOn;
}

/** Playback rate range of the recorded thunder (req 28.9). */
export const THUNDER_RATE_MIN = 0.88;
export const THUNDER_RATE_MAX = 1.08;

/** Deterministic playbackRate in [THUNDER_RATE_MIN, THUNDER_RATE_MAX] for one strike (no Math.random). */
export function thunderRate(seed: number, index: number): number {
  let h = ((seed | 0) ^ Math.imul((index | 0) + 1, 0x9e3779b1) ^ Math.imul(0x7e, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  const u = (h >>> 0) / 4294967296;
  return THUNDER_RATE_MIN + u * (THUNDER_RATE_MAX - THUNDER_RATE_MIN);
}
