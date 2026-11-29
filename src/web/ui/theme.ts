import type { CSSProperties } from "react";
/**
 * Shared look for the Village UI: parchment like the Chronicle panel, a thin gold border, Caveat
 * handwriting and the Pirata One gothic face. Both fonts are bundled from @fontsource (see
 * `theme.css` and the web entry); nothing is fetched from a remote font service.
 */
export const GOTHIC_FONT = '"Pirata One", "UnifrakturMaguntia", "Old English Text MT", Georgia, serif';
/** Caveat first, then local handwriting faces as a fallback while the bundled font loads. */
export const HANDWRITTEN_FONT = '"Caveat", "Bradley Hand", "Segoe Print", "Chalkboard SE", "Comic Sans MS", "Apple Chancery", cursive';
export const INK = "#3b2414";
export const PARCHMENT_LIGHT = "#f6e9c8";
export const GOLD = "#b8893a";
export const PARCHMENT_FILL = "linear-gradient(160deg, #f6e9c8 0%, #ead3a2 55%, #dcbf86 100%)";
/** Class for every UI button and select. Rules live in `theme.css` (hover, pressed, focus ring). */
export const UI_BUTTON_CLASS = "hc-btn";
/** Parchment card style shared by the stats card and similar small panels. */
export const parchmentCard: CSSProperties = {
  color: INK,
  background: PARCHMENT_FILL,
  border: `1px solid ${GOLD}`,
  borderRadius: 6,
  boxShadow: "0 4px 16px rgba(0,0,0,0.4), inset 0 0 20px rgba(120,80,30,0.3)",
};
