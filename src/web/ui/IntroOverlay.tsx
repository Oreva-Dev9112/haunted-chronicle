import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { CURSED_TITLE, titleBlend } from "../state/dawn";
import { useDawnValue } from "../state/dawnStore";

/** Cozy welcome. Rendered from the active view model only. */
export function IntroOverlay({ view, phase = "cozy" }: { view: VillageViewModel; phase?: Phase }) {
  // 0 while cursed, 1 once the village is finished; the title cross-fades with it (a cut under reduced motion).
  const dawn = useDawnValue();
  if (view.mode === "cursed") {
    // Title only in the cursed Phase; a Cursed preview during cozy shows none.
    if (phase !== "cursed") return null;
    const name = view.stats.projectName;
    const blend = titleBlend(name ? dawn : 0);
    const style = { margin: 0, fontSize: 32, letterSpacing: 2, gridArea: "1 / 1", textAlign: "center" } as const;
    return (
      <header
        aria-label="Title"
        style={{ position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", color: "#f2e6d0", font: "system-ui, sans-serif", pointerEvents: "none", display: "grid", textShadow: dawn > 0 ? "0 1px 6px rgba(60,30,0,0.55)" : undefined }}
      >
        {blend.cursed > 0 && <h1 style={{ ...style, opacity: blend.cursed }}>{CURSED_TITLE}</h1>}
        {name && blend.project > 0 && <h1 style={{ ...style, opacity: blend.project }}>{name}</h1>}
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
