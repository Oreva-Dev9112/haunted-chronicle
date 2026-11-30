// Hosted demo player (req 19.3, 19.5): feeds Recording frames to the same World_Engine as the live
// Tool, with `ctx.nowMs = frame.atMs`. Pure and deterministic: no clock is read here. The wall
// clock arrives as an argument to the playback functions.
import { reduceChronicle } from "@core/chronicle";
import { applyFinishDeclaration } from "@core/finished";
import type { Recording } from "@core/recording";
import type { Snapshot, WorldState } from "@core/types";
import { applyPromptSignal, deriveWorldState, type DeriveResult } from "@core/world";

export interface PlayerState {
  /** Number of frames applied so far. */
  applied: number;
  /** Null before the first frame is applied. */
  world: WorldState | null;
  snapshot: Snapshot | null;
}

/** The cozy start: nothing applied yet. */
export function startPlayer(): PlayerState {
  return { applied: 0, world: null, snapshot: null };
}

/**
 * Applies every frame with `atMs <= toMs` not yet applied, in recording order. The first frame
 * derives from `previous = null`. A `prompt` frame then calls `applyPromptSignal`, a `finish`
 * frame `applyFinishDeclaration`. Each step's events go through `reduceChronicle`. Finally quiet
 * Chronicle groups close at `toMs`, as the live server does on its timer.
 */
export function advancePlayer(recording: Recording, state: PlayerState, toMs: number): PlayerState {
  let { applied, world, snapshot } = state;
  const step = (r: DeriveResult, nowMs: number): WorldState => reduceChronicle(r.world, r.events, { nowMs });
  while (applied < recording.frames.length && recording.frames[applied]!.atMs <= toMs) {
    const frame = recording.frames[applied]!;
    const ctx = { nowMs: frame.atMs };
    // Groups that went quiet before this frame close first, on the world they closed on live (the
    // server's timer). This keeps the Chronicle independent of how far apart the ticks are.
    if (world !== null) world = reduceChronicle(world, [], ctx);
    snapshot = frame.snapshot;
    world = step(deriveWorldState(frame.snapshot, world, ctx), ctx.nowMs);
    if (frame.signal === "prompt") world = step(applyPromptSignal(world, ctx), ctx.nowMs);
    if (frame.signal === "finish") world = step(applyFinishDeclaration(world, frame.snapshot, ctx), ctx.nowMs);
    applied++;
  }
  if (world !== null) world = reduceChronicle(world, [], { nowMs: toMs });
  return { applied, world, snapshot };
}

/** Last frame time; the replay ends there. */
export function recordingDurationMs(recording: Recording): number {
  return recording.frames.at(-1)?.atMs ?? 0;
}

// --- Idle-gap compression ---------------------------------------------------------------------

/** Longest quiet stretch the replay shows; longer gaps between frames play in this time. */
export const MAX_GAP_MS = 2000;

/**
 * Playback time of each frame. `atMs[i]` is frame i's recorded time, `playMs[i]` its playback
 * time; both start at an origin of 0 (index 0 here), so the arrays have one entry more than the
 * Recording has frames. `durationMs` is the compressed length of the replay.
 */
export interface Timeline {
  atMs: number[];
  playMs: number[];
  durationMs: number;
}

/**
 * Compresses idle gaps: a gap between consecutive frames (or before the first frame) longer than
 * `maxGapMs` plays in `maxGapMs`; shorter gaps play at real speed. Pure.
 */
export function compressTimeline(frames: readonly { atMs: number }[], maxGapMs = MAX_GAP_MS): Timeline {
  const atMs = [0];
  const playMs = [0];
  for (const f of frames) {
    const gap = Math.max(0, f.atMs - atMs[atMs.length - 1]!);
    atMs.push(f.atMs);
    playMs.push(playMs[playMs.length - 1]! + Math.min(gap, maxGapMs));
  }
  return { atMs, playMs, durationMs: playMs[playMs.length - 1]! };
}

/**
 * Recorded time at playback time `playMs`. Inside a compressed gap the recorded clock runs faster,
 * so it reaches the next frame's real `atMs` exactly when that frame plays and Chronicle groups
 * that close on quiet time close on the way. Monotonic; past the end it runs at real speed.
 */
export function toRecordedTime(t: Timeline, playMs: number): number {
  if (playMs <= 0) return Math.max(0, playMs);
  let lo = 0;
  let hi = t.playMs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t.playMs[mid]! <= playMs) lo = mid;
    else hi = mid - 1;
  }
  const p0 = t.playMs[lo]!;
  const a0 = t.atMs[lo]!;
  if (lo === t.playMs.length - 1) return a0 + (playMs - p0);
  const dp = t.playMs[lo + 1]! - p0;
  const da = t.atMs[lo + 1]! - a0;
  return Math.min(t.atMs[lo + 1]!, a0 + ((playMs - p0) * da) / dp);
}

// --- Playback clock (play, pause, restart) ---------------------------------------------------

export interface Playback {
  playing: boolean;
  /** Playback time held while paused, or reached at `sinceWallMs` while playing. */
  baseMs: number;
  sinceWallMs: number;
}

/** Playback at the cozy start (time 0), playing or paused. */
export function createPlayback(wallMs: number, playing = true): Playback {
  return { playing, baseMs: 0, sinceWallMs: wallMs };
}

/** Playback time at `wallMs`, clamped to `[0, durationMs]`. Paused playback holds its time. */
export function playbackTime(p: Playback, wallMs: number, durationMs: number): number {
  const t = p.playing ? p.baseMs + Math.max(0, wallMs - p.sinceWallMs) : p.baseMs;
  return Math.min(Math.max(0, t), durationMs);
}

export function pausePlayback(p: Playback, wallMs: number, durationMs: number): Playback {
  if (!p.playing) return p;
  return { playing: false, baseMs: playbackTime(p, wallMs, durationMs), sinceWallMs: wallMs };
}

/** Resumes from the held time; at the end of the replay it starts over from the cozy start. */
export function playPlayback(p: Playback, wallMs: number, durationMs: number): Playback {
  if (p.playing) return p;
  const baseMs = p.baseMs >= durationMs && durationMs > 0 ? 0 : p.baseMs;
  return { playing: true, baseMs, sinceWallMs: wallMs };
}

/** Back to the cozy start, keeping the play/pause choice. */
export function restartPlayback(p: Playback, wallMs: number): Playback {
  return createPlayback(wallMs, p.playing);
}
