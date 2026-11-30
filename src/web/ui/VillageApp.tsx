// Shared presentational Village: the scene and UI driven by one world projection.
// The live page feeds it from the SSE stream, the hosted demo from its Recording player.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { VillageScene } from "../scene/VillageScene";
import { useViewMode } from "../state/viewMode";
import { revealTiming, useJinxReveal } from "../state/jinx";
import { useReducedMotion } from "../state/reducedMotion";
import { useQuality } from "../state/quality";
import { focusCamera } from "../state/cameraFocus";
import { dawnTarget } from "../state/dawn";
import { useDawnDriver } from "../state/dawnStore";
import { stormActive, useStormDriver } from "../state/storm";
import { createStormAudio } from "../audio/storm";
import { JinxOverlay } from "./JinxOverlay";
import { IntroOverlay } from "./IntroOverlay";
import { Toggles } from "./Toggles";
import { ChroniclePanel } from "./ChroniclePanel";
import { FinishedBanner } from "./FinishedBanner";

export interface VillageAppProps {
  /** Both projections of the same world; null until the first world arrives. */
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  /** Shown while cozy as "Send first prompt" only when given. */
  onSendFirstPrompt?: () => void;
  /** Extra controls rendered between the finished banner and the toggles (e.g. the finish button). */
  children?: ReactNode;
}

export function VillageApp({ views, phase, jinxSeq, finished, onSendFirstPrompt, children }: VillageAppProps) {
  const { mode, setMode } = useViewMode(phase);
  const reduced = useReducedMotion();
  const quality = useQuality(views?.cursed.citizens.length ?? 0);
  const reveal = useJinxReveal(views !== null, jinxSeq, reduced, () => setMode("cursed"));
  // Until the swap, keep the cozy projection; then show cursedView of the current state.
  const view = views ? (reveal.swapped ? views[mode] : views.cozy) : null;
  // The finish dawn follows the Cursed_View's `finished` flag only; the Cozy_View keeps the cozy look.
  useDawnDriver(dawnTarget(view), reduced);
  // Storm: lightning in the scene and synthesized sound, both only in the cursed, unfinished view.
  const storm = stormActive(view);
  const audio = useMemo(() => createStormAudio(), []);
  const [sound, setSound] = useState(false);
  useStormDriver(storm, audio);
  useEffect(() => audio.setWindActive(storm), [audio, storm]);
  useEffect(() => () => audio.dispose(), [audio]);
  const onSound = (on: boolean) => {
    setSound(on);
    audio.setEnabled(on); // inside the click: the AudioContext is created or resumed on a user gesture
  };
  return (
    <>
      <VillageScene view={view} quality={quality.tier} />
      {view && <IntroOverlay view={view} phase={phase} />}
      {view && <ChroniclePanel view={view} onFocus={focusCamera} />}
      {reveal.playing && <JinxOverlay reducedMotion={reduced} durationMs={revealTiming(reduced).endMs} />}
      <FinishedBanner finished={finished} reducedMotion={reduced} />
      {children}
      <Toggles mode={mode} phase={phase} onMode={setMode} onSendFirstPrompt={onSendFirstPrompt} quality={quality.tier} onQuality={quality.setCap} sound={sound} onSound={onSound} />
    </>
  );
}
