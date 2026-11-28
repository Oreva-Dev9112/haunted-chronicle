import { useCallback, useState } from "react";
import type { Phase } from "@core/types";
import type { ViewMode } from "@core/view";

/** View_Mode is client-only presentation. Until the user picks one it follows the Phase. */
export function resolveViewMode(choice: ViewMode | null, phase: Phase): ViewMode {
  return choice ?? phase;
}

export function useViewMode(phase: Phase): { mode: ViewMode; setMode: (m: ViewMode) => void } {
  const [choice, setChoice] = useState<ViewMode | null>(null);
  const setMode = useCallback((m: ViewMode) => setChoice(m), []);
  return { mode: resolveViewMode(choice, phase), setMode };
}

/** Tells the village server the first prompt was sent. Resolves to the Phase it reports. */
export async function sendFirstPrompt(fetchFn: typeof fetch = fetch): Promise<Phase | null> {
  try {
    const res = await fetchFn("/api/prompt-signal", { method: "POST" });
    if (!res.ok) return null;
    const body = (await res.json()) as { phase?: Phase };
    return body.phase ?? null;
  } catch {
    return null;
  }
}
