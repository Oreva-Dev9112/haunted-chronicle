import type { ChronicleEntry, Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useId, useState } from "react";
import { focusCitizenPathFor, focusTileFor } from "../state/cameraFocus";
import { HANDWRITTEN_FONT, INK, PARCHMENT_FILL, UI_BUTTON_CLASS } from "./theme";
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
  const entries = view.mode === "cursed" && view.chronicle !== null ? newestFirst(view.chronicle) : [];
  // Derived-state update during render: opens before paint, and only for the first entry.
  if (entries.length > 0 && !ui.autoOpened) setUi({ open: true, autoOpened: true });
  if (view.mode !== "cursed" || view.chronicle === null) return null;
  const open = ui.open;
  const toggle = () => setUi((s) => ({ open: !s.open, autoOpened: true }));
  return (
    <aside
      aria-label="The Chronicle"
      style={{
        position: "fixed",
        top: `calc(var(--hc-toolbar-bottom, 44px) + 12px)`,
        right: 12,
        ...(open
          ? {
              bottom: 100,
              width: 300,
              maxWidth: "calc(100vw - 24px)",
              display: "flex",
              flexDirection: "column",
              padding: "14px 16px",
              boxSizing: "border-box",
              color: INK,
              background: PARCHMENT_FILL,
              border: "1px solid #6b4a2b",
              borderRadius: 6,
              boxShadow: "0 6px 24px rgba(0,0,0,0.45), inset 0 0 30px rgba(120,80,30,0.35)",
            }
          : {}),
      }}
    >
      {/* One button for both states so keyboard focus stays on it when it toggles. */}
      <button
        type="button"
        className={UI_BUTTON_CLASS}
        data-part="toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        title={open ? "Collapse the Chronicle" : "Open the Chronicle"}
        style={open ? { position: "absolute", top: 8, right: 8, padding: "0 10px", fontSize: 17 } : undefined}
        onClick={toggle}
      >
        {open ? "Hide" : "The Chronicle"}
      </button>
      <div id={bodyId} hidden={!open} style={open ? { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 } : undefined}>
        <h2 style={{ margin: "0 0 8px", font: `700 26px ${HANDWRITTEN_FONT}`, textAlign: "center", borderBottom: "1px solid rgba(107,74,43,0.5)", paddingBottom: 6 }}>
          The Chronicle
        </h2>
        {entries.length === 0 ? (
          <p style={{ margin: 0, font: `italic 16px ${HANDWRITTEN_FONT}`, opacity: 0.75 }}>The pages are still blank.</p>
        ) : (
          <ol style={{ listStyle: "none", margin: 0, padding: 0, overflowY: "auto", flex: 1 }}>
            {entries.map((e) => {
              const tile = focusTileFor(e, view);
              return (
                <li key={e.seq} style={{ borderBottom: "1px dashed rgba(107,74,43,0.4)" }}>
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
                    <code data-part="evidence" style={{ display: "block", marginTop: 4, font: `11px/1.3 ${MONO_FONT}`, color: "#5a3a22", overflowWrap: "anywhere" }}>
                      {evidenceLine(e)}
                    </code>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </aside>
  );
}
