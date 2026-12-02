import { useEffect, useState } from "react";
import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { createWorldFeed, type WorldFeedState } from "./worldFeed";
import { pushFocus } from "./orbCommands";

/** Pure: the file path of a `focus` server-sent event (`{ path, atMs }`), or null when the data is not that. */
export function parseFocusEvent(data: string): string | null {
  try {
    const body = JSON.parse(data) as { path?: unknown };
    return typeof body.path === "string" && body.path.length > 0 && body.path.length <= 512 ? body.path : null;
  } catch {
    return null;
  }
}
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
  /** Both projections of the same world. The selected View_Mode picks one. */
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
}
/**
 * Subscribes to `GET /api/events` (SSE event `world`, data `{projectName, world}`). A message that is the same
 * text as the last one, or that changes nothing the page shows, causes no state change and no parse (see worldFeed.ts).
 */
export function useWorldStream(url = "/api/events"): WorldStream {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<WorldFeedState | null>(null);
  useEffect(() => {
    const source = new EventSource(url);
    const feed = createWorldFeed();
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener("world", (ev) => {
      const next = feed.accept((ev as MessageEvent<string>).data);
      if (next) setState(next);
    });
    // Cosmetic: the MCP server asks the Chronicler orb to spotlight a file. Nothing is kept or sent back; the orb drops it in Cozy.
    source.addEventListener("focus", (ev) => {
      const path = parseFocusEvent((ev as MessageEvent<string>).data);
      if (path !== null) pushFocus(path);
    });
    return () => source.close();
  }, [url]);
  return {
    connected,
    projectName: state?.projectName ?? null,
    phase: state?.phase ?? "cozy",
    jinxSeq: state?.jinxSeq ?? null,
    finished: state?.finished ?? false,
    canFinish: state?.canFinish ?? false,
    views: state?.views ?? null,
  };
}
