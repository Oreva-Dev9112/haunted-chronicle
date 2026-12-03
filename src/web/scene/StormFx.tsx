import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { VillageViewModel } from "@core/view";
import { getDawn } from "../state/dawnStore";
import { readRainOverride } from "../state/rainOverride";
import { startStormClock, stormActive, stormElapsedMs } from "../state/storm";
import { emitThunder, getStormFrame, setRainLevel, stormDirector } from "../state/stormFx";
import { jinxIntroElapsed } from "../state/jinxIntro";
import { recordStartle } from "../state/startle";
import { jinxRainGate } from "./jinxIntro";
import { orbCommands, queueClear, queuePush, stampCommands } from "../state/orbCommands";
import { landDueSick } from "./stormSick";
import { rainTarget, rainWithDawn, stepRain, wetness } from "./rainMath";
import { MAX_SICK_STRIKES_PER_UPDATE, clearStormFrame, detectNewlySick, thunderDelayMs, thunderLoudness, type Strike } from "./strikes";
import { setRoofWetness } from "./wet";
import { tileToWorld } from "./tiles";

/**
 * Drives the cursed storm once per animation frame (mount it before the components that read the shared
 * storm frame). It only reads the VillageViewModel:
 * - the shown rain level eases toward `rainTarget(view)` (the cursed view's sick count) and fades with the dawn;
 * - a Citizen that went healthy -> sick between two Cursed views is queued for the Chronicler orb (task 23.24), which flies to
 *   the house and zaps it; the strike lands as the zap ends, or at SICK_DEADLINE_MS if the orb has not got there;
 * - random strikes follow the seeded schedule, sooner in heavy rain;
 * - everything goes through the director's flash-rate cap;
 * - at the real JINX the rain waits for the first thunder and then rises (jinxRainGate); every strike also startles the bats and crows.
 * In the Cozy view or once finished the frame stays empty and the rain level is 0.
 */
export function StormFx({ view, reducedMotion, radius }: { view: VillageViewModel; reducedMotion: boolean; radius: number }) {
  const active = stormActive(view);
  const night = view.ambience === "night";
  const live = useRef({ view, active, night, reducedMotion, radius });
  live.current = { view, active, night, reducedMotion, radius };
  const houses = useMemo(() => new Map(view.citizens.map((c) => [c.path, tileToWorld(c.tile)] as const)), [view.citizens]);
  const housesRef = useRef(houses);
  housesRef.current = houses;
  const prev = useRef<VillageViewModel | null>(null);
  const pending = useRef<string[]>([]);
  /** Strikes landed this frame (reused). */
  const landed = useMemo<Strike[]>(() => new Array<Strike>(MAX_SICK_STRIKES_PER_UPDATE * 4), []);
  const shown = useRef(0);
  // Localhost-only checking flag (`?rain=`): null everywhere else and in the demo build.
  const override = useMemo(readRainOverride, []);

  useEffect(() => {
    if (active) startStormClock();
  }, [active]);
  useEffect(() => {
    // Never on the first view, a Preview switch or the JINX swap: detectNewlySick needs two Cursed views.
    if (active) pending.current.push(...detectNewlySick(prev.current, view).slice(0, MAX_SICK_STRIKES_PER_UPDATE));
    else pending.current.length = 0;
    prev.current = view;
  }, [view, active]);

  const thunder = (s: Strike, now: number, frameMs: number, sick: boolean) => {
    const flashDelaySec = Math.max(0, (s.flashAt[0]! - now) / 1000);
    emitThunder({ seed: stormDirector.seed, index: s.id, delaySec: flashDelaySec + thunderDelayMs(s.dist) / 1000, loudness: thunderLoudness(s.dist), sick, flashDelaySec });
    // The bats and the fence crows near the bolt are startled as it flashes (task 23.27).
    recordStartle(frameMs + Math.max(0, s.flashAt[0]! - now), s.x, s.z, 2 * live.current.radius);
  };

  useFrame((st, dt) => {
    const l = live.current;
    const frameMs = st.clock.elapsedTime * 1000;
    // Rain: eases toward the view's target; the Cozy view is always dry.
    // At the real JINX the rain starts only after the first thunder and rises from nothing (task 23.27); otherwise the gate is 1.
    const gate = jinxRainGate(jinxIntroElapsed(l.reducedMotion));
    shown.current = l.night ? stepRain(shown.current, rainTarget(l.view, override) * gate, Math.min(dt, 0.1) * 1000) : 0;
    const level = rainWithDawn(shown.current, getDawn());
    setRainLevel(level);
    setRoofWetness(l.night ? wetness(level) : 0);

    const frame = getStormFrame();
    const now = stormElapsedMs();
    if (now === null) {
      clearStormFrame(frame);
      return;
    }
    if (!l.active) {
      clearStormFrame(frame);
      stormDirector.idle(now);
      queueClear(orbCommands.sick);
      return;
    }
    // Newly sick houses wait for the orb's zap; the lightning is requested when it lands (or after the deadline).
    const queue = pending.current;
    while (queue.length > 0) queuePush(orbCommands.sick, queue.shift()!, frameMs);
    stampCommands(orbCommands, frameMs);
    const nLanded = landDueSick(orbCommands, frameMs, now, housesRef.current, stormDirector, landed);
    for (let i = 0; i < nLanded; i++) thunder(landed[i]!, now, frameMs, true);
    const s = stormDirector.tick(now, level, 2 * l.radius);
    if (s) thunder(s, now, frameMs, false);
    stormDirector.sample(now, l.reducedMotion, frame);
  });
  return null;
}
