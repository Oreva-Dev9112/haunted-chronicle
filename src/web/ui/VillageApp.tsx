// Shared presentational Village: the scene and UI driven by one world projection.
// The live page feeds it from the SSE stream, the hosted demo from its Recording player.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { VillageScene } from "../scene/VillageScene";
import { useViewMode } from "../state/viewMode";
import { revealTiming, useJinxReveal } from "../state/jinx";
import { beginJinxIntro, takeJinxScream } from "../state/jinxIntro";
import { screamOnJinx } from "@core/voice";
import { setReducedMotion, useReducedMotion } from "../state/reducedMotion";
import { useQuality } from "../state/quality";
import { focusCamera } from "../state/cameraFocus";
import { endGlow, startGlow } from "../state/focusGlow";
import { dawnTarget } from "../state/dawn";
import { useDawnDriver } from "../state/dawnStore";
import { stormActive } from "../state/storm";
import { getRainLevel, onThunder } from "../state/stormFx";
import { onBell } from "../state/deathStore";
import { installPageVisibility, onPageHidden, pageClock, pageNow } from "../state/visibility";
import { windAt } from "../scene/wind";
import { createStormAudio } from "../audio/storm";
import { createVoicePlayer } from "../audio/voice";
import { createSfxPlayer } from "../audio/sfx";
import { createVoiceClickHandler, setVoiceClickHandler } from "../state/voice";
import { JinxOverlay } from "./JinxOverlay";
import { IntroOverlay } from "./IntroOverlay";
import { useIntro } from "../state/intro";
import { ControlsHint } from "./ControlsHint";
import { Toggles } from "./Toggles";
import { ChroniclePanel } from "./ChroniclePanel";
import { FinishedBanner } from "./FinishedBanner";
import { Letterbox, useDirectorKeys } from "../scene/camera/DirectorMode";

export interface VillageAppProps {
  /** Both projections of the same world; null until the first world arrives. */
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  /** Extra controls rendered between the finished banner and the toggles (e.g. the finish button). */
  children?: ReactNode;
}

/** Hidden UI keeps its state (panel scroll, banner fade); `contents` leaves the layout unchanged when shown. */
const hideWhile = (hidden: boolean) => ({ display: hidden ? "none" : "contents" }) as const;

export function VillageApp({ views, phase, jinxSeq, finished, children }: VillageAppProps) {
  const { mode, setMode } = useViewMode(phase);
  const reduced = useReducedMotion();
  // CSS cannot see the stored Reduced_Motion choice, so mirror the effective value on the root (theme.css reads it).
  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reduced ? "true" : "false";
  }, [reduced]);
  const quality = useQuality(views?.cursed.citizens.length ?? 0);
  // The tab being hidden freezes the page clock (storm, dawn, glides) and the scene pauses itself (task 23.20).
  useEffect(() => installPageVisibility(), []);
  // The real JINX (never a page loaded on a cursed village, never a Preview switch) starts the fog roll, the first thunder and the rain (task 23.27).
  const reveal = useJinxReveal(views !== null, jinxSeq, reduced, () => {
    beginJinxIntro();
    setMode("cursed");
  });
  // Until the swap, keep the cozy projection; then show cursedView of the current state.
  const view = views ? (reveal.swapped ? views[mode] : views.cozy) : null;
  // The finish dawn follows the Cursed_View's `finished` flag only; the Cozy_View keeps the cozy look.
  useDawnDriver(dawnTarget(view), reduced);
  // Storm: lightning in the scene and synthesized sound, both only in the cursed, unfinished view.
  const storm = stormActive(view);
  // The other projection, built once under the loading overlay to pre-compile its materials.
  const alternate = views && view ? (view === views.cozy ? views.cursed : views.cozy) : null;
  const audio = useMemo(() => createStormAudio(), []);
  const voice = useMemo(() => createVoicePlayer(audio), [audio]);
  const sfx = useMemo(() => createSfxPlayer(audio), [audio]);
  useEffect(() => () => sfx.dispose(), [sfx]);
  const [sound, setSound] = useState(false);
  // Thunder comes from the scene's strikes (a delay that grows with the bolt's distance); the sound ignores it while off.
  // A bolt on a newly sick house also zaps (at most one per 1.5 s); the first thunder of a real JINX also screams (req 28.2-28.4).
  useEffect(
    () =>
      onThunder((e) => {
        audio.thunder(e.seed, e.index, e.delaySec, e.loudness);
        const realJinx = takeJinxScream();
        if (e.sick && audio.enabled) sfx.playZap(pageNow(), e.flashDelaySec);
        if (screamOnJinx({ realJinx, soundOn: audio.enabled })) sfx.playScream(e.delaySec);
      }),
    [audio, sfx],
  );
  // A bell tolls once for each file that dies (task 23.26); the sound ignores it while off.
  useEffect(() => onBell((e) => audio.bell(e.delaySec)), [audio]);
  useEffect(() => audio.setWindActive(storm), [audio, storm]);
  // Rain hiss and wind gusts follow the shown rain level and the shared wind, only while the storm shows.
  useEffect(() => {
    if (!storm) {
      audio.setStormIntensity(0, 0.6);
      return;
    }
    const sync = () => !pageClock.hidden && audio.setStormIntensity(getRainLevel(), windAt(performance.now(), 0, 0, "cursed").strength);
    sync();
    const id = setInterval(sync, 300);
    return () => clearInterval(id);
  }, [audio, storm]);
  // Clicks on a citizen, tombstone or secret grave speak a line, only in the Cursed view, unfinished, with Sound on.
  const gate = useRef({ viewMode: "cozy" as "cozy" | "cursed", finished, soundOn: sound });
  gate.current = { viewMode: view !== null && view === views?.cursed ? "cursed" : "cozy", finished, soundOn: sound };
  useEffect(() => {
    setVoiceClickHandler(createVoiceClickHandler(voice, () => gate.current, Math.random));
    return () => setVoiceClickHandler(null);
  }, [voice]);
  useEffect(() => () => voice.dispose(), [voice]);
  useEffect(() => () => audio.dispose(), [audio]);
  // Hidden tab: the sound fades to silence and the context suspends; it comes back only if the user had it on.
  useEffect(() => onPageHidden((hidden) => audio.setPaused(hidden)), [audio]);
  const onSound = (on: boolean) => {
    setSound(on);
    audio.setEnabled(on); // inside the click: the AudioContext is created or resumed on a user gesture
    if (on) {
      voice.preload();
      sfx.preload();
    } else voice.stop();
  };
  // Director_Mode (req 17): while it plays only the scene, the Jinx effect and the letterbox show.
  const [directing, setDirecting] = useState(false);
  const startDirector = useCallback(() => setDirecting(view !== null), [view]);
  const stopDirector = useCallback(() => setDirecting(false), []);
  useDirectorKeys(directing, startDirector, stopDirector);
  // The intro (req 7.5-7.9): presentation only; a demo restart remounts this component and plays it again.
  const intro = useIntro(phase);
  return (
    <>
      <VillageScene view={view} quality={quality.tier} degrade={quality.degrade} onDegrade={quality.degradeTo} alternate={alternate} directing={directing} onDirectorDone={stopDirector} />
      <div style={hideWhile(directing)}>
        {view && <IntroOverlay view={view} phase={phase} intro={intro} reducedMotion={reduced} />}
        {view && <ChroniclePanel view={view} onFocus={(tile, path) => {
          focusCamera(tile);
          if (path !== null) startGlow(path);
          else endGlow();
        }} />}
      </div>
      {reveal.playing && <JinxOverlay reducedMotion={reduced} durationMs={revealTiming(reduced).endMs} />}
      <div style={hideWhile(directing)}>
        <FinishedBanner finished={finished} reducedMotion={reduced} />
        {children}
        <Toggles mode={mode} onMode={setMode} quality={quality.tier} qualityLabel={quality.label} onQuality={quality.setCap} sound={sound} onSound={onSound} reducedMotion={reduced} onReducedMotion={setReducedMotion} onDirector={startDirector} />
      </div>
      {view && <ControlsHint directing={directing} reducedMotion={reduced} lifted={phase === "cozy"} />}
      {directing && <Letterbox />}
    </>
  );
}
