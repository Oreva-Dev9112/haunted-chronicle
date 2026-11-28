import type { Phase } from "@core/types";
import type { ViewMode } from "@core/view";

const btn = (active: boolean): React.CSSProperties => ({
  padding: "6px 12px",
  borderRadius: 8,
  border: "1px solid #2a1a12",
  background: active ? "#2a1a12" : "rgba(255,255,255,0.9)",
  color: active ? "#fff" : "#2a1a12",
  cursor: "pointer",
});

export interface TogglesProps {
  mode: ViewMode;
  phase: Phase;
  onMode: (m: ViewMode) => void;
  onSendFirstPrompt: () => void;
}

/** Cozy/Cursed switch (View_Mode, never touches Phase) and the first-prompt button. */
export function Toggles({ mode, phase, onMode, onSendFirstPrompt }: TogglesProps) {
  return (
    <nav
      aria-label="View controls"
      style={{ position: "fixed", top: 12, right: 12, display: "flex", gap: 6, font: "13px system-ui, sans-serif" }}
    >
      <button type="button" aria-pressed={mode === "cozy"} style={btn(mode === "cozy")} onClick={() => onMode("cozy")}>
        Cozy
      </button>
      <button type="button" aria-pressed={mode === "cursed"} style={btn(mode === "cursed")} onClick={() => onMode("cursed")}>
        Cursed
      </button>
      {phase === "cozy" && (
        <button type="button" style={btn(false)} onClick={onSendFirstPrompt}>
          Send first prompt
        </button>
      )}
    </nav>
  );
}
