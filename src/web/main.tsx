import { createRoot } from "react-dom/client";
import { VillageScene } from "./scene/VillageScene";
import { useWorldStream } from "./state/useWorldStream";
import { sendFirstPrompt, useViewMode } from "./state/viewMode";
import { revealTiming, useJinxReveal } from "./state/jinx";
import { useReducedMotion } from "./state/reducedMotion";
import { JinxOverlay } from "./ui/JinxOverlay";
import { IntroOverlay } from "./ui/IntroOverlay";
import { Toggles } from "./ui/Toggles";

function App() {
  const { views, phase, jinxSeq } = useWorldStream();
  const { mode, setMode } = useViewMode(phase);
  const reduced = useReducedMotion();
  const reveal = useJinxReveal(views !== null, jinxSeq, reduced, () => setMode("cursed"));
  // Until the swap, keep the cozy projection; then show cursedView of the current state.
  const view = views ? (reveal.swapped ? views[mode] : views.cozy) : null;
  return (
    <>
      <VillageScene view={view} />
      {view && <IntroOverlay view={view} phase={phase} />}
      {reveal.playing && <JinxOverlay reducedMotion={reduced} durationMs={revealTiming(reduced).endMs} />}
      <Toggles mode={mode} phase={phase} onMode={setMode} onSendFirstPrompt={() => void sendFirstPrompt()} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
