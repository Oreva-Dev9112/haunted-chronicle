// Fonts are bundled by Vite from @fontsource (OFL, see CREDITS.md); no remote font requests.
import "@fontsource/pirata-one/latin-400.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
import "../web/ui/theme.css";
import { createRoot } from "react-dom/client";
import { DemoApp } from "./DemoApp";
createRoot(document.getElementById("root")!).render(<DemoApp />);
// Same-origin Vercel Web Analytics (/_vercel/insights), only in Vercel builds; see vite.config.demo.ts.
declare const __VERCEL_ANALYTICS__: boolean;
if (__VERCEL_ANALYTICS__) void import("@vercel/analytics").then((m) => m.inject({ mode: "production" }));
