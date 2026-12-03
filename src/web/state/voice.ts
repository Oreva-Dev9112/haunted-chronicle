import { useSyncExternalStore } from "react";
import { pickLine, voiceAllowed, voiceGroupFor, voiceLineById, type VoiceGroup, type VoiceLineId, type VoiceTarget } from "@core/voice";
import type { ViewMode } from "@core/view";

/** The voice line playing now, or null. A tiny subscribable store for the caption and the orb ring flare. */
let current: VoiceLineId | null = null;
const listeners = new Set<() => void>();

export function getPlayingVoice(): VoiceLineId | null {
  return current;
}

export function setPlayingVoice(id: VoiceLineId | null): void {
  if (id === current) return;
  current = id;
  listeners.forEach((l) => l());
}

export function subscribePlayingVoice(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePlayingVoice(): VoiceLineId | null {
  return useSyncExternalStore(subscribePlayingVoice, getPlayingVoice, () => null);
}

// ---- Clicks ------------------------------------------------------------------------------------------------------
/** Set by VillageApp (it owns the player and knows the view mode, finished flag and Sound). Scene clicks call `speakOnClick`; with no handler nothing happens. */
let clickHandler: ((target: VoiceTarget) => void) | null = null;

export function setVoiceClickHandler(handler: ((target: VoiceTarget) => void) | null): void {
  clickHandler = handler;
}

export function speakOnClick(target: VoiceTarget): void {
  clickHandler?.(target);
}

/**
 * The words to caption a card with: the line playing now, when the card is pinned and the line belongs to the card's group.
 * Otherwise null (a hover card never captions).
 */
export function captionFor(playing: VoiceLineId | null, target: VoiceTarget, pinned: boolean): string | null {
  if (playing === null || !pinned) return null;
  const line = voiceLineById(playing);
  return line.group === voiceGroupFor(target) ? line.caption : null;
}

/** Builds the click handler: picks a line for the target's group (never the group's last line) and plays it when allowed. */
export function createVoiceClickHandler(
  player: { play(id: VoiceLineId): boolean },
  gate: () => { viewMode: ViewMode; finished: boolean; soundOn: boolean },
  rand: () => number,
): (target: VoiceTarget) => void {
  const last = new Map<VoiceGroup, VoiceLineId>();
  return (target) => {
    if (!voiceAllowed(gate())) return;
    const group = voiceGroupFor(target);
    const line = pickLine(group, last.get(group) ?? null, rand);
    if (player.play(line.id)) last.set(group, line.id);
  };
}
