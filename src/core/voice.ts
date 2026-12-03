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
