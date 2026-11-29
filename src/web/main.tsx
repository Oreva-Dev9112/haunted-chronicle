// Fonts are bundled by Vite from @fontsource (OFL, see CREDITS.md); no remote font requests.
import "@fontsource/pirata-one/latin-400.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
import "./ui/theme.css";
import { createRoot } from "react-dom/client";
import { VillageScene } from "./scene/VillageScene";
import { useWorldStream } from "./state/useWorldStream";
import { sendFirstPrompt, useViewMode } from "./state/viewMode";
import { revealTiming, useJinxReveal } from "./state/jinx";
import { useReducedMotion } from "./state/reducedMotion";
import { JinxOverlay } from "./ui/JinxOverlay";
import { IntroOverlay } from "./ui/IntroOverlay";
import { Toggles } from "./ui/Toggles";
import { useQuality } from "./state/quality";
import { ChroniclePanel } from "./ui/ChroniclePanel";
import { FinishButton } from "./ui/FinishButton";
import { FinishedBanner } from "./ui/FinishedBanner";
import { focusCamera } from "./state/cameraFocus";
import { dawnTarget } from "./state/dawn";
import { useDawnDriver } from "./state/dawnStore";

function App() {
  const { views, phase, jinxSeq, finished, canFinish } = useWorldStream();
  const { mode, setMode } = useViewMode(phase);
  const reduced = useReducedMotion();
  const quality = useQuality(views?.cursed.citizens.length ?? 0);
  const reveal = useJinxReveal(views !== null, jinxSeq, reduced, () => setMode("cursed"));
  // Until the swap, keep the cozy projection; then show cursedView of the current state.
  const view = views ? (reveal.swapped ? views[mode] : views.cozy) : null;
  // The finish dawn follows the Cursed_View's `finished` flag only; the Cozy_View keeps the cozy look.
  useDawnDriver(dawnTarget(view), reduced);
  return (
    <>
      <VillageScene view={view} quality={quality.tier} />
      {view && <IntroOverlay view={view} phase={phase} />}
      {view && <ChroniclePanel view={view} onFocus={focusCamera} />}
      {reveal.playing && <JinxOverlay reducedMotion={reduced} durationMs={revealTiming(reduced).endMs} />}
      <FinishedBanner finished={finished} reducedMotion={reduced} />
      <FinishButton canFinish={canFinish} phase={phase} finished={finished} />
      <Toggles mode={mode} phase={phase} onMode={setMode} onSendFirstPrompt={() => void sendFirstPrompt()} quality={quality.tier} onQuality={quality.setCap} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
