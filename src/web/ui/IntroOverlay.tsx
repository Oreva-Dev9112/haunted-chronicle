import { useState, type CSSProperties } from "react";
import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { CURSED_TITLE, titleBlend } from "../state/dawn";
import { useDawnValue } from "../state/dawnStore";
import { useTitleLayout } from "../state/titleLayout";
import { GOTHIC_FONT, HANDWRITTEN_FONT } from "./theme";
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
/** Cozy welcome. Rendered from the active view model only. */
export function IntroOverlay({ view, phase = "cozy" }: { view: VillageViewModel; phase?: Phase }) {
  // 0 while cursed, 1 once the village is finished; the title cross-fades with it (a cut under reduced motion).
  const dawn = useDawnValue();
  const [el, setEl] = useState<HTMLElement | null>(null);
  const layout = useTitleLayout(el);
  const place = { ref: setEl, className: TITLE_CLASS, "data-layout": layout } as const;
  if (view.mode === "cursed") {
    // Title only in the cursed Phase; a Cursed preview during cozy shows none.
    if (phase !== "cursed") return null;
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
  const n = view.stats.fileCount;
  return (
    <header aria-label="Welcome" {...place} style={backdrop}>
      <h1 style={{ margin: 0, font: `700 40px/1.1 ${HANDWRITTEN_FONT}` }}>Welcome to {view.stats.projectName ?? "your project"}</h1>
      <p style={{ margin: "2px 0 0", font: `700 21px/1.2 ${HANDWRITTEN_FONT}` }}>
        {n} files. {n} happy little lives.
      </p>
    </header>
  );
}
