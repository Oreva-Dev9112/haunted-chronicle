/** Flash and the word JINX. With reduced motion it is a slow fade with no flash. */
export function JinxOverlay({ reducedMotion, durationMs }: { reducedMotion: boolean; durationMs: number }) {
  const name = reducedMotion ? "hc-jinx-fade" : "hc-jinx-flash";
  return (
    <div
      role="status"
      aria-label="JINX"
      style={{
        position: "fixed",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: reducedMotion ? "#000" : "#fff",
        color: reducedMotion ? "#fff" : "#b00020",
        font: "900 120px system-ui, sans-serif",
        pointerEvents: "none",
        animation: `${name} ${durationMs}ms ease-in-out forwards`,
      }}
    >
      {/* Only the active keyframe is emitted, so reduced motion carries no flash keyframe (req 8.8, 8.13, 18.3). */}
      <style>
        {reducedMotion
          ? "@keyframes hc-jinx-fade { 0% {opacity:0} 45% {opacity:1} 55% {opacity:1} 100% {opacity:0} }"
          : "@keyframes hc-jinx-flash { 0% {opacity:0} 10% {opacity:1} 60% {opacity:1} 100% {opacity:0} }"}
      </style>
      JINX
    </div>
  );
}
