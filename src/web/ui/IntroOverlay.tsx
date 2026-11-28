import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";

/** Cozy welcome. Rendered from the active view model only. */
export function IntroOverlay({ view, phase = "cozy" }: { view: VillageViewModel; phase?: Phase }) {
  if (view.mode === "cursed") {
    // Title only in the cursed Phase; a Cursed preview during cozy shows none.
    if (phase !== "cursed") return null;
    return (
      <header
        aria-label="Title"
        style={{ position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", color: "#f2e6d0", font: "system-ui, sans-serif", pointerEvents: "none" }}
      >
        <h1 style={{ margin: 0, fontSize: 32, letterSpacing: 2 }}>Nevermerge</h1>
      </header>
    );
  }
  const n = view.stats.fileCount;
  return (
    <header
      aria-label="Welcome"
      style={{
        position: "fixed",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        textAlign: "center",
        color: "#2a1a12",
        font: "system-ui, sans-serif",
        pointerEvents: "none",
      }}
    >
      <h1 style={{ margin: 0, fontSize: 32 }}>Welcome to {view.stats.projectName ?? "your project"}</h1>
      <p style={{ margin: "4px 0 0", fontSize: 16 }}>
        {n} files. {n} happy little lives.
      </p>
    </header>
  );
}
