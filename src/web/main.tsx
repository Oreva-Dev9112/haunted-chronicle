// Fonts are bundled by Vite from @fontsource (OFL, see CREDITS.md); no remote font requests.
import "@fontsource/pirata-one/latin-400.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
import "./ui/theme.css";
import { createRoot } from "react-dom/client";
import { useWorldStream } from "./state/useWorldStream";
import { LiveVillage } from "./ui/LiveVillage";
function App() {
  const { views, phase, jinxSeq, finished, canFinish, hookInstalled } = useWorldStream();
  return <LiveVillage views={views} phase={phase} jinxSeq={jinxSeq} finished={finished} canFinish={canFinish} hookInstalled={hookInstalled} />;
}
createRoot(document.getElementById("root")!).render(<App />);
