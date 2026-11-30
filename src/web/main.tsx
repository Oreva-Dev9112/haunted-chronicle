// Fonts are bundled by Vite from @fontsource (OFL, see CREDITS.md); no remote font requests.
import "@fontsource/pirata-one/latin-400.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
import "./ui/theme.css";
import { createRoot } from "react-dom/client";
import { useWorldStream } from "./state/useWorldStream";
import { sendFirstPrompt } from "./state/viewMode";
import { FinishButton } from "./ui/FinishButton";
import { VillageApp } from "./ui/VillageApp";
function App() {
  const { views, phase, jinxSeq, finished, canFinish } = useWorldStream();
  return (
    <VillageApp views={views} phase={phase} jinxSeq={jinxSeq} finished={finished} onSendFirstPrompt={() => void sendFirstPrompt()}>
      <FinishButton canFinish={canFinish} phase={phase} finished={finished} />
    </VillageApp>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
