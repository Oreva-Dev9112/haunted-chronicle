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
/** Dark scroll look of the Chronicle panel (req 30.3). Gold ink on #1c140d is about 10:1, the evidence tone about 7:1. */
export const SCROLL_INK = "#e8c98a"; // 11.4:1 on SCROLL_VELLUM_TOP, 10.3:1 on SCROLL_VELLUM_BOTTOM (7.7:1 and 7.1:1 at the 0.8 opacity of path lines)
export const SCROLL_EVIDENCE_INK = "#c9a96a"; // 8.1:1 on SCROLL_VELLUM_TOP, 7.3:1 on SCROLL_VELLUM_BOTTOM
export const SCROLL_VELLUM_TOP = "#1c140d";
export const SCROLL_VELLUM_BOTTOM = "#2a1d12";
/** Roll and unroll time of the Chronicle scroll, in ms (keep in step with `--hc-scroll-ms` in theme.css). */
export const SCROLL_ROLL_MS = 600;
/** Burnt edge of the dark scroll cards and the rust-bronze rim of the buttons. */
export const SCROLL_EDGE = "#5c3a1c";
/** Muted heading rule and sick tone for dark cards. Sick red #ff8a7a on #1c140d is about 8:1. */
export const SCROLL_RULE = "rgba(201,169,106,0.45)";
export const SCROLL_SICK_INK = "#ff8a7a"; // 7.9:1 on SCROLL_VELLUM_TOP, 7.2:1 on SCROLL_VELLUM_BOTTOM
/** Haunted button: wood fill, parchment-gold text (#f0d9a0 on #3a2616 about 10:1), lit-candle pressed state (#2a1606 on #f0b050 about 8:1). */
export const BUTTON_TEXT = "#f0d9a0"; // 10.3:1 on BUTTON_WOOD_TOP, 13.2:1 on BUTTON_WOOD_BOTTOM (12.1:1 on the middle stop #2b1a0d)
export const BUTTON_WOOD_TOP = "#3a2616";
export const BUTTON_WOOD_BOTTOM = "#1f1209";
export const BUTTON_EDGE = "#8a6a3a";
export const BUTTON_CANDLE_FILL = "#f0b050";
export const BUTTON_CANDLE_TEXT = "#2a1606"; // 9.1:1 on BUTTON_CANDLE_FILL (12.1:1 on the light stop #ffd27a, 6.5:1 on the dark stop #d98f2e)
export const BUTTON_FOCUS = "#ffd75e";

/** Dark scroll card style shared by the stats card, hover cards, Settings menu and hints: near-black vellum, candle-gold ink, burnt edges. */
export const parchmentCard: CSSProperties = {
  color: SCROLL_INK,
  background: `radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0,0,0,0.55) 100%), linear-gradient(180deg, ${SCROLL_VELLUM_TOP} 0%, ${SCROLL_VELLUM_BOTTOM} 100%)`,
  border: `1px solid ${SCROLL_EDGE}`,
  borderRadius: 4,
  boxShadow: "0 4px 16px rgba(0,0,0,0.6), inset 0 0 18px rgba(0,0,0,0.7), inset 0 0 3px rgba(150,60,20,0.5)",
};
