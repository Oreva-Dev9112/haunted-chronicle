import { describe, expect, it } from "vitest";
import { sceneKitStatus, REQUIRED_SCENE_MODELS, type Kit } from "../../src/web/scene/kit";
import { loadingPresentation } from "../../src/web/state/loading";
import { LIGHTNING_CYCLE_SECONDS, LIGHTNING_DURATION_SECONDS, LIGHTNING_EVENTS_SECONDS, lightningLevel } from "../../src/web/scene/weather";
import { vignetteFor } from "../../src/web/scene/PostFx";

describe("scene loading gate", () => {
  it("keeps an opaque waking screen before every required model is ready, then fades or cuts", () => {
    expect(sceneKitStatus(null)).toBe("loading");
    expect(loadingPresentation("loading", false)).toEqual({ visible: true, message: "The village is waking…", sceneOpacity: 0, transitionMs: 450 });
    expect(loadingPresentation("ready", false)).toEqual({ visible: false, message: null, sceneOpacity: 1, transitionMs: 450 });
    expect(loadingPresentation("ready", true).transitionMs).toBe(0);
  });

  it("holds the opaque screen and exposes an error state after a load or required-model failure", () => {
    expect(sceneKitStatus("failed")).toBe("error");
    const incomplete: Kit = { parts: (index) => index === REQUIRED_SCENE_MODELS[0] ? [{ geometry: {} as never, material: {} as never }] : [] };
    expect(sceneKitStatus(incomplete)).toBe("error");
    expect(loadingPresentation("error", false)).toMatchObject({ visible: true, message: "The village could not wake.", sceneOpacity: 0 });
  });
});

describe("cursed weather and grading", () => {
  it("uses a deterministic faint single flash with every gap between 30 and 60 seconds", () => {
    const gaps = LIGHTNING_EVENTS_SECONDS.map((event, index) => index === 0 ? event + LIGHTNING_CYCLE_SECONDS - LIGHTNING_EVENTS_SECONDS.at(-1)! : event - LIGHTNING_EVENTS_SECONDS[index - 1]!);
    expect(gaps.every((gap) => gap >= 30 && gap <= 60)).toBe(true);
    expect(lightningLevel(37 + LIGHTNING_DURATION_SECONDS / 2, true, false)).toBeCloseTo(0.22, 6);
    expect(lightningLevel(38, true, false)).toBe(0);
  });

  it("disables lightning outside cursed and under reduced motion, and strengthens only the cursed vignette", () => {
    expect(lightningLevel(37.08, false, false)).toBe(0);
    expect(lightningLevel(37.08, true, true)).toBe(0);
    expect(vignetteFor("day")).toEqual({ offset: 0.25, darkness: 0.6 });
    expect(vignetteFor("night")).toEqual({ offset: 0.18, darkness: 0.82 });
  });
});
