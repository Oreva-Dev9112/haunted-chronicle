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
 * Chronicle groups close at `toMs`, as the live server does on its timer. `maxFrames` caps how many
 * frames are applied in total, so frames sharing one `atMs` can still each be shown for a while.
 */
export function advancePlayer(recording: Recording, state: PlayerState, toMs: number, maxFrames = Infinity): PlayerState {
  let { applied, world, snapshot } = state;
  const step = (r: DeriveResult, nowMs: number): WorldState => reduceChronicle(r.world, r.events, { nowMs });
  const limit = Math.min(recording.frames.length, maxFrames);
  while (applied < limit && recording.frames[applied]!.atMs <= toMs) {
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

// --- Fitting the replay to a target length (task 23.8) ----------------------------------------
export interface FitOptions {
  /** Idle gaps are capped at this first (as `compressTimeline`). */
  maxGapMs: number;
  /** Wanted replay length. The replay is sped up to reach it, never slowed down. */
  targetMs: number;
  /** Shortest time any frame stays on screen before the next one; wins over `targetMs`. */
  minFrameMs: number;
}
export const FIT: FitOptions = { maxGapMs: MAX_GAP_MS, targetMs: 180_000, minFrameMs: 300 };
/**
 * Playback times for a replay of about `targetMs`. Gaps are first capped at `maxGapMs`; then all
 * gaps are scaled by one factor `s <= 1`, and each gap between two frames is raised to at least
 * `minFrameMs` (the lead-in before frame 0 is only scaled). `s` is the largest factor whose total
 * fits `targetMs`. A capped replay already shorter than `targetMs` keeps `s = 1`: no slow motion.
 * When `minFrameMs` alone exceeds `targetMs`, every gap gets `minFrameMs` and the total is longer.
 * Same shape as `compressTimeline`, so `toRecordedTime` maps back to recorded time. Pure.
 */
export function fitTimeline(frames: readonly { atMs: number }[], opts: FitOptions = FIT): Timeline {
  const capped = compressTimeline(frames, opts.maxGapMs);
  const atMs = capped.atMs;
  const gaps = atMs.slice(1).map((_, i) => capped.playMs[i + 1]! - capped.playMs[i]!);
  const play = (s: number, g: number, i: number): number => (i === 0 ? s * g : Math.max(opts.minFrameMs, s * g));
  const total = (s: number): number => gaps.reduce((sum, g, i) => sum + play(s, g, i), 0);
  let s = 1;
  if (total(1) > opts.targetMs) {
    // total(s) is continuous and non-decreasing in s; bisect for total(s) = targetMs.
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 60; k++) {
      const mid = (lo + hi) / 2;
      if (total(mid) <= opts.targetMs) lo = mid;
      else hi = mid;
    }
    s = lo;
  }
  const playMs = [0];
  gaps.forEach((g, i) => playMs.push(playMs[i]! + play(s, g, i)));
  return { atMs, playMs, durationMs: playMs[playMs.length - 1]! };
}
/** Number of frames whose playback time has been reached at `playMs` (at most one per gap). */
export function framesDue(t: Timeline, playMs: number): number {
  let n = 0;
  while (n < t.playMs.length - 1 && t.playMs[n + 1]! <= playMs) n++;
  return n;
}
/** Playback time at which recorded time `atMs` is first reached; inverse of `toRecordedTime`. */
export function toPlaybackTime(t: Timeline, atMs: number): number {
  if (atMs <= 0) return Math.max(0, atMs);
  let i = 0;
  while (i < t.atMs.length - 1 && t.atMs[i + 1]! < atMs) i++;
  if (i === t.atMs.length - 1) return t.playMs[i]! + (atMs - t.atMs[i]!);
  const da = t.atMs[i + 1]! - t.atMs[i]!;
  const dp = t.playMs[i + 1]! - t.playMs[i]!;
  return t.playMs[i]! + ((atMs - t.atMs[i]!) * dp) / da;
}
/** `m:ss` for a replay time in milliseconds (whole seconds, rounded down). */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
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
