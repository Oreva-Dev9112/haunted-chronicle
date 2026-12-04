// Hosted demo (req 19.1, 19.3-19.6): the live Village components fed by the Recording player.
// No server, no fetch, no EventSource: the only network loads are the demo's own assets.
import { useEffect, useMemo, useRef, useState } from "react";
import { parseRecording, type Recording } from "@core/recording";
import { citizenDetails } from "@core/details";
import { cozyView, cursedView } from "@core/view";
import { VillageApp } from "../web/ui/VillageApp";
import { HANDWRITTEN_FONT, UI_BUTTON_CLASS, parchmentCard } from "../web/ui/theme";
import bundled from "./recording.json";
import {
  advancePlayer,
  createPlayback,
  fitTimeline,
  formatClock,
  framesDue,
  pausePlayback,
  playPlayback,
  playbackTime,
  restartPlayback,
  startPlayer,
  toRecordedTime,
  type Playback,
  type PlayerState,
} from "./recordingPlayer";

const TICK_MS = 100;
const wallNow = (): number => performance.now();

export function DemoApp({ input = bundled as unknown }: { input?: unknown }) {
  const parsed = useMemo(() => parseRecording(input), [input]);
  if ("error" in parsed) {
    return (
      <div role="alert" style={{ ...parchmentCard, position: "fixed", top: "40%", left: "50%", transform: "translateX(-50%)", padding: "14px 22px", font: `700 20px ${HANDWRITTEN_FONT}` }}>
        The demo recording could not be read: {parsed.error}
      </div>
    );
  }
  return <DemoPlayer recording={parsed.recording} />;
}

function DemoPlayer({ recording }: { recording: Recording }) {
  // Playback runs on the fitted timeline (idle gaps capped at 8 s, then sped up to about 3 minutes,
  // each frame on screen for at least 0.3 s); the player and core still see each frame's recorded atMs.
  const timeline = useMemo(() => fitTimeline(recording.frames), [recording]);
  const durationMs = timeline.durationMs;
  // Whole seconds, so the progress text re-renders at most once a second.
  const totalS = Math.round(durationMs / 1000);
  const [elapsedS, setElapsedS] = useState(0);
  const showTime = (t: number) => setElapsedS(t >= durationMs ? totalS : Math.min(totalS, Math.floor(t / 1000)));
  const [playback, setPlayback] = useState<Playback>(() => createPlayback(wallNow()));
  const [player, setPlayer] = useState<PlayerState>(() => advancePlayer(recording, startPlayer(), 0, framesDue(timeline, 0)));
  // A restart remounts the Village so the view mode and the Reveal start over from the cozy start.
  const [run, setRun] = useState(0);
  const playbackRef = useRef(playback);
  playbackRef.current = playback;

  useEffect(() => {
    if (!playback.playing) return;
    const id = setInterval(() => {
      const t = playbackTime(playbackRef.current, wallNow(), durationMs);
      setPlayer((s) => advancePlayer(recording, s, toRecordedTime(timeline, t), framesDue(timeline, t)));
      showTime(t);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playback.playing, recording, timeline, durationMs]);

  const { world, snapshot } = player;
  const views = useMemo(() => {
    if (!world) return null;
    const name = snapshot?.projectName ?? null;
    // Hover-card facts come from the recorded Snapshot with the same pure function the server uses.
    const details = snapshot ? citizenDetails(snapshot, world) : {};
    return { cozy: cozyView(world, name, details), cursed: cursedView(world, name, details) };
  }, [world, snapshot]);

  const restart = () => {
    setPlayback((p) => restartPlayback(p, wallNow()));
    setPlayer(advancePlayer(recording, startPlayer(), 0, framesDue(timeline, 0)));
    setElapsedS(0);
    setRun((n) => n + 1);
  };

  return (
    <VillageApp key={run} views={views} phase={world?.phase ?? "cozy"} jinxSeq={world?.jinxSeq ?? null} finished={world?.finished ?? false}>
      <nav
        aria-label="Replay controls"
        style={{ position: "fixed", left: "50%", bottom: 28, transform: "translateX(-50%)", display: "flex", gap: 6, font: `700 19px ${HANDWRITTEN_FONT}` }}
      >
        <button type="button" className={UI_BUTTON_CLASS} aria-label="Play replay" disabled={playback.playing} onClick={() => setPlayback((p) => playPlayback(p, wallNow(), durationMs))}>
          Play
        </button>
        <button type="button" className={UI_BUTTON_CLASS} aria-label="Pause replay" disabled={!playback.playing} onClick={() => {
            const p = pausePlayback(playbackRef.current, wallNow(), durationMs);
            setPlayback(p);
            showTime(p.baseMs);
          }}>
          Pause
        </button>
        <button type="button" className={UI_BUTTON_CLASS} aria-label="Restart replay" onClick={restart}>
          Restart
        </button>
        <span aria-label="Replay progress" style={{ ...parchmentCard, padding: "4px 12px", display: "flex", alignItems: "center", fontVariantNumeric: "tabular-nums" }}>
          {formatClock(elapsedS * 1000)} / {formatClock(totalS * 1000)}
        </span>
      </nav>
    </VillageApp>
  );
}
