import { useEffect, useState } from "react";
import type { Phase } from "@core/types";
import { HANDWRITTEN_FONT } from "./ChroniclePanel";

export const FINISH_LABEL = "It is finished";
export const BLOCKED_TEXT = "Something still haunts the village.";
export const FAILED_TEXT = "The village would not hear you. Try again.";

/** Reads the per-server token the village server injected into index.html (req 13.6). */
export function readFinishToken(doc: Document = document): string {
  return doc.querySelector('meta[name="haunted-token"]')?.getAttribute("content") ?? "";
}

export interface FinishButtonProps {
  /** The core finish gate as evaluated by the server on the real Snapshot (never View_Mode). */
  canFinish: boolean;
  phase: Phase;
  finished: boolean;
}

/**
 * The "It is finished" button (req 13.1, 13.2). Renders nothing unless the gate passes, the phase is
 * cursed, and the village is not yet finished. Only a click here declares the project finished.
 */
export function FinishButton({ canFinish, phase, finished }: FinishButtonProps) {
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // A fresh gate verdict replaces any local result.
  useEffect(() => {
    setBlocked(false);
  }, [canFinish]);
  useEffect(() => {
    if (finished) setMessage(null);
  }, [finished]);

  async function declare(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/finish", { method: "POST", headers: { "x-haunted-token": readFinishToken() } });
      if (res.status === 409) {
        setBlocked(true);
        setMessage(BLOCKED_TEXT);
      } else if (!res.ok) {
        setMessage(FAILED_TEXT);
      }
      // On 200 the new world, with `finished: true`, arrives over SSE.
    } catch {
      setMessage(FAILED_TEXT);
    } finally {
      setBusy(false);
    }
  }

  const visible = canFinish && phase === "cursed" && !finished && !blocked;
  if (!visible && !message) return null;
  return (
    <div
      style={{ position: "fixed", left: "50%", bottom: 28, transform: "translateX(-50%)", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}
    >
      <style>{`.hc-finish:focus-visible{outline:3px solid #f2d58a;outline-offset:3px}.hc-finish:hover:not(:disabled){background:#4a2e1c}`}</style>
      {visible && (
        <button
          type="button"
          className="hc-finish"
          aria-label={FINISH_LABEL}
          disabled={busy}
          onClick={() => void declare()}
          style={{
            padding: "12px 34px",
            font: `700 22px ${HANDWRITTEN_FONT}`,
            letterSpacing: 1,
            color: "#f6e9c8",
            background: "#2a1a12",
            border: "1px solid #d9b36c",
            borderRadius: 8,
            boxShadow: "0 4px 18px rgba(0,0,0,0.5), 0 0 14px rgba(217,179,108,0.35)",
            cursor: busy ? "wait" : "pointer",
            opacity: busy ? 0.7 : 1,
          }}
        >
          {FINISH_LABEL}
        </button>
      )}
      {message && (
        <p role="status" style={{ margin: 0, padding: "4px 12px", borderRadius: 6, font: `italic 16px ${HANDWRITTEN_FONT}`, color: "#f6e9c8", background: "rgba(42,26,18,0.85)" }}>
          {message}
        </p>
      )}
    </div>
  );
}
