// Shared storm look (task 23.17). One mutable frame written once per animation frame by the scene's
// StormFx component and read by the sky light, the bolts, the window flashes, the castle eyes and the
// wet materials; plus the thunder events the sound listens to. Presentation only, never WorldState.
import { StormDirector, newStormFrame, type StormFrame } from "../scene/strikes";
import { STORM_SEED } from "../scene/weather";

export const stormDirector = new StormDirector(STORM_SEED);
const frame: StormFrame = newStormFrame();
/** Shown rain level 0..1 (smoothed; follows the cursed view's sick count, fades with the dawn). */
let rain = 0;

export const getStormFrame = (): StormFrame => frame;
export const getRainLevel = (): number => rain;
export const setRainLevel = (v: number): void => {
  rain = v;
};

export interface ThunderEvent {
  seed: number;
  /** Strike id: varies the voice. */
  index: number;
  /** Seconds from now until the thunder starts (flash delay plus the distance delay). */
  delaySec: number;
  /** 0..1, falling with distance. */
  loudness: number;
  /** True when the bolt lands on a newly sick house (the sound plays a zap with the flash). */
  sick: boolean;
  /** Seconds from now until the flash (no distance delay): when the zap sounds. */
  flashDelaySec: number;
}
type ThunderListener = (e: ThunderEvent) => void;
const listeners = new Set<ThunderListener>();
export function onThunder(l: ThunderListener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function emitThunder(e: ThunderEvent): void {
  for (const l of listeners) l(e);
}

/** Test helper: back to a calm, empty storm. */
export function resetStormFx(): void {
  stormDirector.reset();
  rain = 0;
  frame.flash = 0;
  frame.eye = 0;
  frame.nBolts = 0;
  frame.nWindows = 0;
  listeners.clear();
}
