import type { ChronicleEntry, Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useEffect, useId, useState } from "react";
import { useReducedMotion } from "../state/reducedMotion";
import { focusCitizenPathFor, focusTileFor } from "../state/cameraFocus";
import { HANDWRITTEN_FONT, SCROLL_EVIDENCE_INK, SCROLL_ROLL_MS, UI_BUTTON_CLASS } from "./theme";
/** Caveat is bundled locally (see theme.ts); no web fonts are fetched from a remote service. */
export { HANDWRITTEN_FONT };
export const MONO_FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

/** Evidence_Line text: path, then line number, then detail when known. */
export function evidenceLine(entry: ChronicleEntry): string {
  const { path, line, detail } = entry.evidence;
  return `${path}${line !== undefined ? `:${line}` : ""}${detail ? ` · ${detail}` : ""}`;
}

/** Entries newest first (req 15.2). Seq gives the order of occurrence. */
export function newestFirst(entries: readonly ChronicleEntry[]): ChronicleEntry[] {
  return [...entries].sort((a, b) => b.seq - a.seq);
}

export interface ChroniclePanelProps {
  view: VillageViewModel;
  /** Called with the house or Tombstone tile of a selected entry, and the citizen path when the focus lands on a house (starts the glow, req 29). */
  onFocus: (tile: Tile, citizenPath: string | null) => void;
}

/**
 * Parchment notebook beside the Village (req 15). Shown only in the Cursed view. The entries
 * come from `cursedView`, already limited to `seq >= jinxSeq` (req 15.8).
 *
 * While there are no entries it is a small "The Chronicle" tab. The very first entry opens it
 * once; after that only the user opens or collapses it (state lives here, nothing is persisted).
 */
export function ChroniclePanel({ view, onFocus }: ChroniclePanelProps) {
  const bodyId = useId();
  const [ui, setUi] = useState({ open: false, autoOpened: false });
  const reduced = useReducedMotion();
  // True only while the sheet rolls back up after "Hide". The body is already hidden then (req 30.5).
  const [rollingUp, setRollingUp] = useState(false);
  useEffect(() => {
    if (!rollingUp) return;
    const id = setTimeout(() => setRollingUp(false), SCROLL_ROLL_MS);
    return () => clearTimeout(id);
  }, [rollingUp]);
  const entries = view.mode === "cursed" && view.chronicle !== null ? newestFirst(view.chronicle) : [];
  // Derived-state update during render: opens before paint, and only for the first entry.
  if (entries.length > 0 && !ui.autoOpened) setUi({ open: true, autoOpened: true });
  if (view.mode !== "cursed" || view.chronicle === null) return null;
  const open = ui.open;
  const toggle = () => {
    setRollingUp(open && !reduced);
    setUi((s) => ({ open: !s.open, autoOpened: true }));
  };
  const sheetShown = open || rollingUp;
  const anim = reduced ? undefined : open ? "down" : "up";
  return (
    <aside
      aria-label="The Chronicle"
      style={{
        position: "fixed",
        top: `calc(var(--hc-toolbar-bottom, 44px) + 12px)`,
        right: 12,
        ...(sheetShown ? { bottom: 100, width: 300, maxWidth: "calc(100vw - 24px)" } : {}),
      }}
    >
      {sheetShown ? <div className="hc-scroll-roller" data-edge="top" aria-hidden="true" /> : null}
      {sheetShown ? <div className="hc-scroll-roller" data-edge="bottom" data-anim={anim} aria-hidden="true" /> : null}
      {/* One button for both states so keyboard focus stays on it when it toggles. */}
      <button
        type="button"
        className={UI_BUTTON_CLASS}
        data-part="toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        title={open ? "Collapse the Chronicle" : "Open the Chronicle"}
        data-scroll={open ? "open" : "closed"}
        style={open ? { position: "absolute", top: 28, right: 12, padding: "0 10px", fontSize: 17 } : undefined}
        onClick={toggle}
      >
        {open ? "Hide" : "The Chronicle"}
      </button>
      <div className={sheetShown ? "hc-scroll-sheet" : undefined} data-anim={sheetShown ? anim : undefined}>
      <div id={bodyId} className="hc-scroll-body" hidden={!open} style={open ? { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 } : undefined}>
        <h2 style={{ margin: "0 0 8px", font: `700 26px ${HANDWRITTEN_FONT}`, textAlign: "center", borderBottom: "1px solid rgba(232,201,138,0.35)", paddingBottom: 6 }}>
          The Chronicle
        </h2>
        {entries.length === 0 ? (
          <p style={{ margin: 0, font: `italic 16px ${HANDWRITTEN_FONT}`, opacity: 0.75 }}>The pages are still blank.</p>
        ) : (
          <ol style={{ listStyle: "none", margin: 0, padding: 0, overflowY: "auto", flex: 1 }}>
            {entries.map((e) => {
              const tile = focusTileFor(e, view);
              return (
                <li key={e.seq} style={{ borderBottom: "1px dashed rgba(232,201,138,0.25)" }}>
                  <button
                    type="button"
                    disabled={tile === null}
                    onClick={() => tile && onFocus(tile, focusCitizenPathFor(e, view))}
                    title={tile ? "Show in the village" : undefined}
                    style={{
                      display: "block",
                      width: "100%",
                      textAlign: "left",
                      padding: "8px 2px",
                      background: "none",
                      border: "none",
                      color: "inherit",
                      cursor: tile ? "pointer" : "default",
                    }}
                  >
                    <span data-part="text" style={{ display: "block", font: `17px/1.3 ${HANDWRITTEN_FONT}` }}>
                      {e.text}
                    </span>
                    <code data-part="evidence" style={{ display: "block", marginTop: 4, font: `11px/1.3 ${MONO_FONT}`, color: SCROLL_EVIDENCE_INK, overflowWrap: "anywhere" }}>
                      {evidenceLine(e)}
                    </code>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      </div>
    </aside>
  );
}
