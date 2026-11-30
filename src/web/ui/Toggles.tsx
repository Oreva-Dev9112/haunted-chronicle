import type { Phase } from "@core/types";
import type { ViewMode } from "@core/view";
import { useRef } from "react";
import { QUALITY_TIERS, isQualityTier, type QualityTier } from "../state/quality";
import { TOOLBAR_ID, TOOLBAR_MARGIN, useToolbarMetrics } from "../state/titleLayout";
import { HANDWRITTEN_FONT, UI_BUTTON_CLASS, parchmentCard } from "./theme";
export interface TogglesProps {
  mode: ViewMode;
  phase: Phase;
  onMode: (m: ViewMode) => void;
  /** The "Send first prompt" button shows while cozy only when given. */
  onSendFirstPrompt?: () => void;
  /** Current render quality tier. The quality switch shows only when `onQuality` is given. */
  quality?: QualityTier;
  onQuality?: (q: QualityTier) => void;
  /** Storm sound (off by default). The sound toggle shows only when `onSound` is given. */
  sound?: boolean;
  onSound?: (on: boolean) => void;
  /** Reduced_Motion setting (req 18.1). The toggle shows only when `onReducedMotion` is given. */
  reducedMotion?: boolean;
  onReducedMotion?: (on: boolean) => void;
  /** Starts Director_Mode (req 17.1). The button shows only when given. */
  onDirector?: () => void;
}
/** Cozy/Cursed switch (View_Mode, never touches Phase) and the first-prompt button. */
export function Toggles({ mode, phase, onMode, onSendFirstPrompt, quality, onQuality, sound = false, onSound, reducedMotion = false, onReducedMotion, onDirector }: TogglesProps) {
  const ref = useRef<HTMLElement>(null);
  useToolbarMetrics(ref);
  return (
    <nav
      ref={ref}
      id={TOOLBAR_ID}
      aria-label="View controls"
      style={{
        position: "fixed",
        top: TOOLBAR_MARGIN,
        right: TOOLBAR_MARGIN,
        maxWidth: `calc(100vw - ${2 * TOOLBAR_MARGIN}px)`,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: 6,
        font: `700 19px ${HANDWRITTEN_FONT}`,
      }}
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
      {onReducedMotion && (
        <button
          type="button"
          className={UI_BUTTON_CLASS}
          aria-pressed={reducedMotion}
          aria-label="Reduce motion"
          title="Fades and cuts instead of flashes and fast motion"
          onClick={() => onReducedMotion(!reducedMotion)}
        >
          Reduce motion
        </button>
      )}
      {onSound && (
        <button type="button" className={UI_BUTTON_CLASS} aria-pressed={sound} aria-label={sound ? "Sound on" : "Sound off"} onClick={() => onSound(!sound)}>
          Sound
        </button>
      )}
      {onDirector && (
        <button type="button" className={UI_BUTTON_CLASS} aria-label="Director mode" aria-pressed={false} title="Play the director shots (D). Escape stops." onClick={onDirector}>
          Director
        </button>
      )}
      {phase === "cozy" && onSendFirstPrompt && (
        <button type="button" className={UI_BUTTON_CLASS} onClick={onSendFirstPrompt}>
          Send first prompt
        </button>
      )}
    </nav>
  );
}
