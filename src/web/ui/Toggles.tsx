import type { Phase } from "@core/types";
import type { ViewMode } from "@core/view";
import { QUALITY_TIERS, isQualityTier, type QualityTier } from "../state/quality";
import { HANDWRITTEN_FONT, UI_BUTTON_CLASS, parchmentCard } from "./theme";
export interface TogglesProps {
  mode: ViewMode;
  phase: Phase;
  onMode: (m: ViewMode) => void;
  onSendFirstPrompt: () => void;
  /** Current render quality tier. The quality switch shows only when `onQuality` is given. */
  quality?: QualityTier;
  onQuality?: (q: QualityTier) => void;
  /** Storm sound (off by default). The sound toggle shows only when `onSound` is given. */
  sound?: boolean;
  onSound?: (on: boolean) => void;
}
/** Cozy/Cursed switch (View_Mode, never touches Phase) and the first-prompt button. */
export function Toggles({ mode, phase, onMode, onSendFirstPrompt, quality, onQuality, sound = false, onSound }: TogglesProps) {
  return (
    <nav
      aria-label="View controls"
      style={{ position: "fixed", top: 12, right: 12, display: "flex", alignItems: "center", gap: 6, font: `700 19px ${HANDWRITTEN_FONT}` }}
    >
      <button type="button" className={UI_BUTTON_CLASS} aria-pressed={mode === "cozy"} onClick={() => onMode("cozy")}>
        Cozy
      </button>
      <button type="button" className={UI_BUTTON_CLASS} aria-pressed={mode === "cursed"} onClick={() => onMode("cursed")}>
        Cursed
      </button>
      {onQuality && (
        <label style={{ ...parchmentCard, display: "flex", alignItems: "center", gap: 6, padding: "2px 4px 2px 10px" }}>
          Quality
          <select
            aria-label="Render quality"
            className={UI_BUTTON_CLASS}
            value={quality ?? "high"}
            onChange={(e) => {
              if (isQualityTier(e.target.value)) onQuality(e.target.value);
            }}
          >
            {QUALITY_TIERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      )}
      {onSound && (
        <button type="button" className={UI_BUTTON_CLASS} aria-pressed={sound} aria-label={sound ? "Sound on" : "Sound off"} onClick={() => onSound(!sound)}>
          Sound
        </button>
      )}
      {phase === "cozy" && (
        <button type="button" className={UI_BUTTON_CLASS} onClick={onSendFirstPrompt}>
          Send first prompt
        </button>
      )}
    </nav>
  );
}
