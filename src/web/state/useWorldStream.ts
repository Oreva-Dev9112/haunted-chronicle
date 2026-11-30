import { useEffect, useMemo, useState } from "react";
import type { Phase, WorldState } from "@core/types";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";

export interface WorldStream {
  connected: boolean;
  projectName: string | null;
  phase: Phase;
  /** Seq of the first_prompt event; null while cozy. */
  jinxSeq: number | null;
  /** The Finished flag of the real world. */
  finished: boolean;
  /** Core finish gate computed by the server on the real Snapshot; independent of View_Mode. */
  canFinish: boolean;
  /** The Kiro hook file is installed, so "Send first prompt" is not offered. False when absent (fallback shown). */
  hookInstalled: boolean;
  /** Both projections of the same world. The selected View_Mode picks one. */
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
}

/** Subscribes to `GET /api/events` (SSE event `world`, data `{projectName, world}`). */
export function useWorldStream(url = "/api/events"): WorldStream {
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState<{ projectName: string; world: WorldState; canFinish: boolean; hookInstalled: boolean } | null>(null);

  useEffect(() => {
    const source = new EventSource(url);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener("world", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as {
          projectName: string;
          world: WorldState;
          canFinish?: boolean;
          hookInstalled?: boolean;
        };
        setMessage({ ...data, canFinish: data.canFinish === true, hookInstalled: data.hookInstalled === true });
      } catch {
        // Ignore malformed messages; the next one replaces them.
      }
    });
    return () => source.close();
  }, [url]);

  const views = useMemo(() => {
    if (!message) return null;
    const { world, projectName } = message;
    return { cozy: cozyView(world, projectName), cursed: cursedView(world, projectName) };
  }, [message]);
  return { connected, projectName: message?.projectName ?? null, phase: message?.world.phase ?? "cozy", jinxSeq: message?.world.jinxSeq ?? null, finished: message?.world.finished ?? false, canFinish: message?.canFinish ?? false, hookInstalled: message?.hookInstalled ?? false, views };
}
