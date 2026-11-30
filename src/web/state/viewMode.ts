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
