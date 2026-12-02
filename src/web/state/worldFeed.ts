import { parseDetails } from "@core/details";
import type { Phase, WorldState } from "@core/types";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
// Turns the raw `world` server-sent messages into the page's state, and leaves everything alone when a message
// changes nothing. Each message carries the whole world; parsing it and rebuilding the view models would make
// every memo in the scene start over (routes for 250 citizens, scenery, house groups ...) for no visible change.

export interface WorldMessage {
  projectName: string;
  world: WorldState;
  canFinish: boolean;
  /** Hover-card facts, one entry per citizen (see `encodeDetails`). Optional; a bad shape is ignored. */
  details?: unknown;
}
export interface Views {
  cozy: VillageViewModel;
  cursed: VillageViewModel;
}
export interface WorldFeedState {
  projectName: string;
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  canFinish: boolean;
  views: Views;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * `next` with every part that equals the same part of `prev` replaced by the `prev` object itself, so unchanged
 * arrays and objects keep their identity (and `prev` comes back whole when nothing changed). Plain data only.
 */
export function shareStructure<T>(prev: T, next: T): T {
  if (prev === next) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length;
    const out = new Array<unknown>(next.length);
    for (let i = 0; i < next.length; i++) {
      out[i] = i < prev.length ? shareStructure(prev[i], next[i]) : next[i];
      if (out[i] !== prev[i]) same = false;
    }
    return (same ? prev : out) as T;
  }
  if (isObject(prev) && isObject(next) && !Array.isArray(prev) && !Array.isArray(next)) {
    const keys = Object.keys(next);
    let same = Object.keys(prev).length === keys.length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      out[k] = k in prev ? shareStructure(prev[k], next[k]) : next[k];
      if (out[k] !== prev[k]) same = false;
    }
    return (same ? prev : out) as T;
  }
  return next;
}

/**
 * One feed per page. `accept(raw)` returns the new state, or null when the message is the same text as the
 * last one, malformed, or leaves every shown value equal (then nothing re-renders).
 */
export function createWorldFeed(): { accept(raw: string): WorldFeedState | null } {
  let lastRaw: string | null = null;
  let current: WorldFeedState | null = null;
  return {
    accept(raw) {
      if (raw === lastRaw) return null;
      let data: { projectName: string; world: WorldState; canFinish?: boolean; details?: unknown };
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        return null;
      }
      lastRaw = raw;
      const details = parseDetails(data.details, data.world.citizens) ?? {};
      const fresh: Views = { cozy: cozyView(data.world, data.projectName, details), cursed: cursedView(data.world, data.projectName, details) };
      const views = current ? shareStructure(current.views, fresh) : fresh;
      const next: WorldFeedState = {
        projectName: data.projectName,
        phase: data.world.phase,
        jinxSeq: data.world.jinxSeq ?? null,
        finished: data.world.finished,
        canFinish: data.canFinish === true,
        views,
      };
      if (current && views === current.views && next.projectName === current.projectName && next.phase === current.phase && next.jinxSeq === current.jinxSeq && next.finished === current.finished && next.canFinish === current.canFinish) {
        return null;
      }
      current = next;
      return next;
    },
  };
}
