import { useEffect, useState } from "react";
import { FINISH_LABEL } from "./FinishButton";
import { HANDWRITTEN_FONT } from "./ChroniclePanel";

/** Centred "It is finished" text once the user has declared it (req 13.3). Never blocks the scene. */
export function FinishedBanner({ finished, reducedMotion }: { finished: boolean; reducedMotion: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!finished) {
      setShown(false);
      return;
    }
    const id = setTimeout(() => setShown(true), 20);
    return () => clearTimeout(id);
  }, [finished]);
  if (!finished) return null;
  return (
    <div
      role="status"
      aria-label={FINISH_LABEL}
      style={{
        position: "fixed",
        top: "38%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        pointerEvents: "none",
        textAlign: "center",
        font: `700 64px ${HANDWRITTEN_FONT}`,
        color: "#fff1c9",
        textShadow: "0 0 24px rgba(255,200,110,0.85), 0 2px 6px rgba(0,0,0,0.6)",
        opacity: shown ? 1 : 0,
        // Reduced motion: a plain fade, no movement. Both modes only change opacity.
        transition: `opacity ${reducedMotion ? 400 : 1600}ms ease`,
      }}
    >
      {FINISH_LABEL}
    </div>
  );
}
