import { useState, type CSSProperties } from "react";
import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { CURSED_TITLE, titleBlend } from "../state/dawn";
import { useDawnValue } from "../state/dawnStore";
import { useTitleLayout } from "../state/titleLayout";
import type { IntroControls } from "../state/intro";
import { GOTHIC_FONT, HANDWRITTEN_FONT, UI_BUTTON_CLASS } from "./theme";
/**
 * Soft dark backdrop so the title stays readable over bright cozy roofs and the cursed night alike.
 * Cream text on this panel stays above 4.5:1 even over a white background. Never takes pointer events.
 * The vertical position comes from `.hc-title` in `theme.css`: the top row while it clears the
 * button bar, below the bar when `data-layout="stacked"` (see `useTitleLayout`).
 */
const backdrop: CSSProperties = {
  position: "fixed",
  width: "max-content",
  maxWidth: "calc(100vw - 24px)",
  boxSizing: "border-box",
  left: "50%",
  transform: "translateX(-50%)",
  padding: "6px 28px 8px",
  borderRadius: 18,
  background: "radial-gradient(ellipse at center, rgba(20,12,8,0.74) 0%, rgba(20,12,8,0.66) 70%, rgba(20,12,8,0.5) 100%)",
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  boxShadow: "0 0 24px 8px rgba(20,12,8,0.35)",
  color: "#fff1d6",
  textAlign: "center",
  textShadow: "0 1px 4px rgba(0,0,0,0.6)",
  pointerEvents: "none",
};
/** Class of the title box; its `top` rules live in `theme.css`. */
export const TITLE_CLASS = "hc-title";
/** The intro line (req 7.9, 19.7), word for word. */
export const INTRO_LINE = "For people building with AI agents who lose track of what the agent broke, what's unfinished and what's risky.";
/** Keyframe of the intro fade; defined in `theme.css`. */
export const INTRO_KEYFRAME = "hc-intro-in";
export interface IntroOverlayProps {
  view: VillageViewModel;
  phase?: Phase;
  /** Intro state and its Skip/Replay handlers. Without it the welcome shows with no intro buttons. */
  intro?: IntroControls;
  /** Reduced_Motion: the intro shows without its fade. */
  reducedMotion?: boolean;
}
/**
 * Title overlay. In the cozy Phase it is the intro: the welcome title, subtitle and intro line,
 * with "Skip intro" while it plays and "Replay intro" after. Rendered from the active view model only.
 */
export function IntroOverlay({ view, phase = "cozy", intro, reducedMotion = false }: IntroOverlayProps) {
  // 0 while cursed, 1 once the village is finished; the title cross-fades with it (a cut under reduced motion).
  const dawn = useDawnValue();
  const [el, setEl] = useState<HTMLElement | null>(null);
  const layout = useTitleLayout(el);
  const place = { ref: setEl, className: TITLE_CLASS, "data-layout": layout } as const;
  // Intro buttons exist only in the cozy Phase (req 7.5); they never touch the Phase or the world.
  const buttons =
    intro && phase === "cozy" ? (
      <nav aria-label="Intro controls" style={{ position: "fixed", left: 12, bottom: 12, display: "flex", gap: 6, font: `700 19px ${HANDWRITTEN_FONT}` }}>
        {intro.playing ? (
          <button type="button" className={UI_BUTTON_CLASS} onClick={intro.onSkip}>
            Skip intro
          </button>
        ) : (
          <button type="button" className={UI_BUTTON_CLASS} onClick={intro.onReplay}>
            Replay intro
          </button>
        )}
      </nav>
    ) : null;
  if (view.mode === "cursed") {
    // A Cursed preview during cozy shows no title, only the intro buttons.
    if (phase !== "cursed") return buttons;
    const name = view.stats.projectName;
    const blend = titleBlend(name ? dawn : 0);
    // Both titles share one grid cell so they cross-fade in place.
    const cell = { margin: 0, gridArea: "1 / 1", alignSelf: "center" } as const;
    return (
      <header aria-label="Title" {...place} style={{ ...backdrop, display: "grid" }}>
        {blend.cursed > 0 && (
          <h1 style={{ ...cell, font: `400 46px/1.1 ${GOTHIC_FONT}`, letterSpacing: 2, opacity: blend.cursed }}>{CURSED_TITLE}</h1>
        )}
        {name && blend.project > 0 && (
          <h1 style={{ ...cell, font: `700 42px/1.1 ${HANDWRITTEN_FONT}`, opacity: blend.project }}>{name}</h1>
        )}
      </header>
    );
  }
  if (intro && !intro.playing) return buttons;
  const n = view.stats.fileCount;
  // The intro animation: the title, then the subtitle, then the intro line fade in. None under reduced motion.
  const fade = (delayMs: number): CSSProperties => (reducedMotion ? {} : { animation: `${INTRO_KEYFRAME} 900ms ease-out ${delayMs}ms both` });
  return (
    <>
      <header key={intro?.run ?? 0} aria-label="Welcome" {...place} style={{ ...backdrop, ...fade(0) }}>
        <h1 style={{ margin: 0, font: `700 40px/1.1 ${HANDWRITTEN_FONT}` }}>Welcome to {view.stats.projectName ?? "your project"}</h1>
        <p style={{ margin: "2px 0 0", font: `700 21px/1.2 ${HANDWRITTEN_FONT}`, ...fade(500) }}>
          {n} files. {n} happy little lives.
        </p>
        {/* width 0 + min-width 100%: the line wraps to the title's width and never widens the box (title layout, 17.10). */}
        <p data-testid="intro-line" style={{ margin: "6px 0 0", width: 0, minWidth: "100%", font: `700 18px/1.2 ${HANDWRITTEN_FONT}`, ...fade(1100) }}>
          {INTRO_LINE}
        </p>
      </header>
      {buttons}
    </>
  );
}
