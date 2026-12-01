import type { ViewMode } from "@core/view";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { QUALITY_TIERS, isQualityTier, type QualityTier } from "../state/quality";
import { TOOLBAR_ID, TOOLBAR_MARGIN, useToolbarMetrics } from "../state/titleLayout";
import { HANDWRITTEN_FONT, UI_BUTTON_CLASS, parchmentCard } from "./theme";
export interface TogglesProps {
  /** View_Mode, set by "Preview: Cozy / Cursed" in Settings. It never touches the Phase or the world. */
  mode: ViewMode;
  onMode: (m: ViewMode) => void;
  /** Current render quality tier. The quality switch shows only when `onQuality` is given. */
  quality?: QualityTier;
  onQuality?: (q: QualityTier) => void;
  /** Read-only line under the quality switch: the active tier and any step the frame-rate controller took ("High (SSAO off)"). */
  qualityLabel?: string;
  /** Storm sound (off by default). The sound toggle shows only when `onSound` is given. */
  sound?: boolean;
  onSound?: (on: boolean) => void;
  /** Reduced_Motion setting (req 18.1). The toggle shows only when `onReducedMotion` is given. */
  reducedMotion?: boolean;
  onReducedMotion?: (on: boolean) => void;
  /** Starts Director_Mode (req 17.1). The button shows only when given. */
  onDirector?: () => void;
}
/**
 * The top bar: Director and a "Settings" disclosure holding Preview (Cozy / Cursed View_Mode), Quality,
 * Sound and Reduce motion. The settings panel is absolutely positioned, so it does not change the bar's
 * measured size (title layout, `--hc-toolbar-bottom`).
 */
export function Toggles({ mode, onMode, quality, qualityLabel, onQuality, sound = false, onSound, reducedMotion = false, onReducedMotion, onDirector }: TogglesProps) {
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
        zIndex: 30,
        maxWidth: `calc(100vw - ${2 * TOOLBAR_MARGIN}px)`,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: 6,
        font: `700 19px ${HANDWRITTEN_FONT}`,
      }}
    >
      {onDirector && (
        <button type="button" className={UI_BUTTON_CLASS} aria-label="Director mode" aria-pressed={false} title="Play the director shots (D). Escape stops." onClick={onDirector}>
          Director
        </button>
      )}
      <SettingsMenu mode={mode} onMode={onMode} quality={quality} qualityLabel={qualityLabel} onQuality={onQuality} sound={sound} onSound={onSound} reducedMotion={reducedMotion} onReducedMotion={onReducedMotion} />
    </nav>
  );
}

type SettingsProps = Pick<TogglesProps, "mode" | "onMode" | "quality" | "qualityLabel" | "onQuality" | "sound" | "onSound" | "reducedMotion" | "onReducedMotion">;

/** WAI-ARIA disclosure: a button with aria-expanded/aria-controls and a named group of form controls. */
function SettingsMenu({ mode, onMode, quality, qualityLabel, onQuality, sound = false, onSound, reducedMotion = false, onReducedMotion }: SettingsProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const previewId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Opening moves focus to the first control.
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>("select, button")?.focus();
  }, [open]);

  // A click outside closes it, without moving focus.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (open && e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }} onKeyDown={onKeyDown}>
      <button ref={buttonRef} type="button" className={UI_BUTTON_CLASS} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        Settings
      </button>
      <div
        ref={panelRef}
        id={panelId}
        role="group"
        aria-label="Settings"
        hidden={!open}
        style={{
          ...parchmentCard,
          position: "absolute",
          top: "calc(100% + 6px)",
          right: 0,
          display: open ? "flex" : "none",
          flexDirection: "column",
          alignItems: "stretch",
          gap: 6,
          padding: 8,
          whiteSpace: "nowrap",
        }}
      >
        <div role="group" aria-labelledby={previewId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, paddingLeft: 4 }}>
          <span id={previewId}>Preview</span>
          <span style={{ display: "flex", gap: 6 }}>
            <button type="button" className={UI_BUTTON_CLASS} aria-pressed={mode === "cozy"} onClick={() => onMode("cozy")}>
              Cozy
            </button>
            <button type="button" className={UI_BUTTON_CLASS} aria-pressed={mode === "cursed"} onClick={() => onMode("cursed")}>
              Cursed
            </button>
          </span>
        </div>
        {onQuality && (
          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, paddingLeft: 4 }}>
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
        {onQuality && qualityLabel && (
          <div role="status" aria-live="polite" style={{ paddingLeft: 4, fontSize: "0.85em", opacity: 0.8 }}>
            Quality: {qualityLabel}
          </div>
        )}
        {onSound && (
          <button type="button" className={UI_BUTTON_CLASS} aria-pressed={sound} aria-label={sound ? "Sound on" : "Sound off"} onClick={() => onSound(!sound)}>
            Sound
          </button>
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
      </div>
    </div>
  );
}
