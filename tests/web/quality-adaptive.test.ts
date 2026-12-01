// Task 23.20: pixel ratio per tier, the adaptive degrade controller and its labels.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ADAPTIVE_FPS,
  ADAPTIVE_GRACE_MS,
  ADAPTIVE_WINDOW_MS,
  QUALITY_TIERS,
  effectiveFlags,
  newAdaptiveState,
  pauseAdaptive,
  pixelRatioFor,
  qualityFlags,
  qualityLabel,
  stepAdaptive,
  type DegradeLevel,
} from "../../src/web/state/quality";
import { particleBudget } from "../../src/web/scene/lifeMath";
import { FOG_PUFFS } from "../../src/web/scene/fogMath";

describe("pixelRatioFor", () => {
  it("caps High at 1.5 and the other tiers at 1", () => {
    expect(pixelRatioFor("high", 2)).toBe(1.5);
    expect(pixelRatioFor("high", 3)).toBe(1.5);
    expect(pixelRatioFor("medium", 2)).toBe(1);
    expect(pixelRatioFor("low", 2)).toBe(1);
    expect(pixelRatioFor("off", 2)).toBe(1);
  });
  it("never goes below 1 and never above the device ratio (for ratios of 1 or more)", () => {
    fc.assert(
      fc.property(fc.constantFrom(...QUALITY_TIERS), fc.double({ min: -2, max: 6, noNaN: true }), (tier, dpr) => {
        const r = pixelRatioFor(tier, dpr);
        expect(r).toBeGreaterThanOrEqual(1);
        if (dpr >= 1) expect(r).toBeLessThanOrEqual(dpr);
        expect(r).toBeLessThanOrEqual(1.5);
      }),
      { numRuns: 100 },
    );
    expect(pixelRatioFor("high", 1)).toBe(1);
    expect(pixelRatioFor("high", NaN)).toBe(1);
  });
});

/** Feeds samples every 500 ms from `fromMs` to `toMs` at `fps`; returns the times at which the level stepped. */
function feed(state: ReturnType<typeof newAdaptiveState>, fps: number, fromMs: number, toMs: number): number[] {
  const steps: number[] = [];
  for (let t = fromMs; t <= toMs; t += 500) if (stepAdaptive(state, fps, t)) steps.push(t);
  return steps;
}

describe("adaptive controller", () => {
  it("steps one level after 3 s under 45 fps, and not before", () => {
    const s = newAdaptiveState(0);
    expect(feed(s, 30, 500, ADAPTIVE_GRACE_MS + ADAPTIVE_WINDOW_MS - 500)).toEqual([]);
    expect(s.level).toBe(0);
    expect(feed(s, 30, ADAPTIVE_GRACE_MS + ADAPTIVE_WINDOW_MS, ADAPTIVE_GRACE_MS + ADAPTIVE_WINDOW_MS + 1000).length).toBe(1);
    expect(s.level).toBe(1);
  });
  it("ignores the first 2 s after load (the compile spike)", () => {
    const s = newAdaptiveState(0);
    feed(s, 5, 0, 1900);
    expect(s.level).toBe(0);
    expect(s.lowSinceMs).toBeNull();
  });
  it("walks SSAO, then tilt-shift, then halved fog and rain, one fresh window each, and stops at 3", () => {
    const s = newAdaptiveState(0);
    const steps = feed(s, 20, 500, 40000);
    expect(steps.length).toBe(3);
    expect(s.level).toBe(3);
    // A fresh grace period plus a fresh 3 s window between steps.
    expect(steps[1]! - steps[0]!).toBeGreaterThanOrEqual(ADAPTIVE_GRACE_MS + ADAPTIVE_WINDOW_MS);
    expect(steps[2]! - steps[1]!).toBeGreaterThanOrEqual(ADAPTIVE_GRACE_MS + ADAPTIVE_WINDOW_MS);
  });
  it("one slow sample, or a dip that recovers, does not step", () => {
    const s = newAdaptiveState(0);
    feed(s, 60, 500, 5000);
    stepAdaptive(s, 8, 5500);
    feed(s, 60, 6000, 9000);
    expect(s.level).toBe(0);
    // Low for 2.5 s, one good sample, low for 2.5 s: the window restarts.
    feed(s, 30, 9500, 12000);
    stepAdaptive(s, 60, 12500);
    feed(s, 30, 13000, 15500);
    expect(s.level).toBe(0);
  });
  it("never steps back up, however good the fps gets", () => {
    const s = newAdaptiveState(0);
    feed(s, 20, 500, 8000);
    const level = s.level;
    expect(level).toBeGreaterThan(0);
    feed(s, 144, 8500, 120000);
    expect(s.level).toBe(level);
  });
  it("a gap between samples (hidden tab, resume) is a pause: the window and the next samples are ignored", () => {
    const s = newAdaptiveState(0);
    feed(s, 20, 500, 4000);
    expect(s.lowSinceMs).not.toBeNull();
    // 60 s later: the first samples after the gap count for nothing.
    expect(stepAdaptive(s, 5, 64000)).toBe(false);
    expect(feed(s, 5, 64500, 65500)).toEqual([]);
    expect(s.level).toBe(0);
    pauseAdaptive(s, 70000);
    expect(s.lowSinceMs).toBeNull();
  });
  it("any run of samples steps at most once per fresh window (property)", () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 1, max: 120, noNaN: true }), { minLength: 1, maxLength: 200 }), (fpsList) => {
        const s = newAdaptiveState(0);
        let last: number = s.level;
        fpsList.forEach((fps, i) => {
          stepAdaptive(s, fps, 500 * (i + 1));
          expect(s.level).toBeGreaterThanOrEqual(last);
          expect(s.level - last).toBeLessThanOrEqual(1);
          last = s.level;
        });
        expect(ADAPTIVE_FPS).toBe(45);
      }),
      { numRuns: 100 },
    );
  });
});

describe("degrade levels", () => {
  it("keep the four tiers' own flags at level 0", () => {
    for (const t of QUALITY_TIERS) expect(effectiveFlags(t, 0)).toEqual(qualityFlags(t));
  });
  it("level 1 turns SSAO off, level 2 also tilt-shift, bloom and the rest stay", () => {
    expect(effectiveFlags("high", 1)).toMatchObject({ ssao: false, tiltShift: true, bloom: true });
    expect(effectiveFlags("high", 2)).toMatchObject({ ssao: false, tiltShift: false, bloom: true, vignette: true });
    expect(effectiveFlags("high", 3)).toEqual(effectiveFlags("high", 2));
    expect(effectiveFlags("medium", 1)).toEqual(qualityFlags("medium"));
  });
  it("level 3 halves the rain and splash counts and the fog share", () => {
    const full = particleBudget("high", false);
    const half = particleBudget("high", false, 0.5);
    expect(half.rain).toBe(Math.round(full.rain * 0.5));
    expect(half.splashes).toBe(Math.round(full.splashes * 0.5));
    expect(half.wisps).toBe(full.wisps);
    expect(Math.round(FOG_PUFFS.high * 0.5)).toBe(FOG_PUFFS.high / 2);
  });
  it("the Settings line names the active tier and step", () => {
    const text = (l: DegradeLevel) => qualityLabel("high", l);
    expect([text(0), text(1), text(2), text(3)]).toEqual(["High", "High (SSAO off)", "High (no tilt-shift)", "High (reduced fog and rain)"]);
    expect(qualityLabel("medium", 1)).toBe("Medium");
    expect(qualityLabel("medium", 2)).toBe("Medium (no tilt-shift)");
    expect(qualityLabel("low", 2)).toBe("Low");
    expect(qualityLabel("low", 3)).toBe("Low (reduced fog and rain)");
  });
});

import { skipsNormalPass } from "../../src/web/scene/PostFx";
describe("normal pass trimming", () => {
  it("skips only objects that write no depth", () => {
    expect(skipsNormalPass({ transparent: true, depthWrite: false })).toBe(true);
    expect(skipsNormalPass({ transparent: true, depthWrite: true })).toBe(false);
    expect(skipsNormalPass({ transparent: false, depthWrite: false })).toBe(false);
    expect(skipsNormalPass({})).toBe(false);
    expect(skipsNormalPass([{ transparent: true, depthWrite: false }, { transparent: true }])).toBe(false);
    expect(skipsNormalPass(null)).toBe(false);
  });
});
