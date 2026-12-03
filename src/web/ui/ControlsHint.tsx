// Camera controls hint (req 6.11, 6.12): bottom-left, shown on load, fades after 8 s, comes back with the "?" button.
import { useEffect, useState, type CSSProperties } from "react";
import { HANDWRITTEN_FONT, INK, UI_BUTTON_CLASS, parchmentCard } from "./theme";

/** The hint, word for word (middle dots U+00B7). */
export const CONTROLS_HINT = "Drag to turn · Two-finger swipe or arrows to move · Pinch or scroll wheel to zoom";
export const HINT_FADE_AFTER_MS = 8000;
export const HINT_FADE_MS = 600;

export interface HintState {
  sinceLoadMs: number;
  hovering: boolean;
  focused: boolean;
  directing: boolean;
  /** Toggled by a tap on the "?" button (touch has no hover). */
  pinned?: boolean;
}

/** Visible during the first 8 s, and while the "?" button is hovered, focused or pinned; never in Director_Mode. */
export function hintVisible(s: HintState): boolean {
  if (s.directing) return false;
  return s.sinceLoadMs < HINT_FADE_AFTER_MS || s.hovering || s.focused || s.pinned === true;
}

/** `lifted`: the intro's Skip/Replay buttons share the bottom-left corner, so the hint stacks above them. */
export function ControlsHint({ directing, reducedMotion, lifted }: { directing: boolean; reducedMotion: boolean; lifted: boolean }) {
  const [expired, setExpired] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setExpired(true), HINT_FADE_AFTER_MS);
    return () => clearTimeout(id);
  }, []);
  if (directing) return null;
  const visible = hintVisible({ sinceLoadMs: expired ? HINT_FADE_AFTER_MS : 0, hovering, focused, directing, pinned });
  const text: CSSProperties = {
    ...parchmentCard,
    padding: "4px 12px",
    font: `700 19px/1.2 ${HANDWRITTEN_FONT}`,
    color: INK,
    maxWidth: "min(640px, calc(100vw - 120px))",
    opacity: visible ? 1 : 0,
    transition: reducedMotion ? "none" : `opacity ${HINT_FADE_MS}ms ease`,
    pointerEvents: "none",
  };
  return (
    <div style={{ position: "fixed", left: 12, bottom: lifted ? 54 : 12, display: "flex", alignItems: "center", gap: 8, pointerEvents: "none" }}>
      <button
        type="button"
        className={UI_BUTTON_CLASS}
        aria-label="Camera controls"
        style={{ pointerEvents: "auto" }}
        onPointerEnter={(e) => e.pointerType !== "touch" && setHovering(true)}
        onPointerLeave={() => setHovering(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setPinned(false);
        }}
        onClick={() => !hovering && setPinned((p) => !p)}>
        ?
      </button>
      <div data-testid="controls-hint" data-visible={visible} aria-hidden={!visible} style={text}>
        {CONTROLS_HINT}
      </div>
    </div>
  );
}
