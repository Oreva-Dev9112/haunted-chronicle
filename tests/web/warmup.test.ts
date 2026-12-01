// Task 23.20: the pre-compile warm-up plan.
import { describe, expect, it } from "vitest";
import { WARMUP_TIMEOUT_MS, WARM_DONE, hiddenRenderables, nextWarmStep, warmViewFor, warmupExpired, warmupSequence, type WarmNode } from "../../src/web/scene/warmupPlan";

describe("warm-up plan", () => {
  it("builds the shown view, the other view, then the shown view again", () => {
    expect(warmupSequence(true)).toEqual(["shown", "alternate", "shown"]);
    expect(warmupSequence(false)).toEqual(["shown"]);
    expect(nextWarmStep(0, true)).toBe(1);
    expect(nextWarmStep(1, true)).toBe(2);
    expect(nextWarmStep(2, true)).toBe(WARM_DONE);
    expect(nextWarmStep(0, false)).toBe(WARM_DONE);
  });
  it("renders the alternate view only at step 1 and the shown view otherwise", () => {
    expect([0, 1, 2, WARM_DONE].map((s) => warmViewFor(s, "cozy", "cursed"))).toEqual(["cozy", "cursed", "cozy", "cozy"]);
    expect(warmViewFor(1, "cozy", null)).toBe("cozy");
  });
  it("every hidden renderable (bolts, rain at zero strength, unlit effects) is on the compile list, lights are not", () => {
    const n = (name: string, visible: boolean, children: WarmNode[] = [], isLight = false): WarmNode => ({ name, visible, children, isLight });
    const root = n("scene", true, [
      n("lightning-bolts", true, [n("bolt-0", false), n("bolt-1", false)]),
      n("rain", true, [n("rain-streaks", false), n("rain-splashes", false)]),
      n("fog", true, [n("puffs", true)]),
      n("lightning-light", false, [], true),
      n("moon", false, [n("halo", true)]),
    ]);
    const names = hiddenRenderables(root).map((x) => x.name);
    expect(names.sort()).toEqual(["bolt-0", "bolt-1", "moon", "rain-splashes", "rain-streaks"]);
  });
  it("never holds the loading overlay longer than 5 s", () => {
    expect(WARMUP_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    expect(warmupExpired(0, 4999)).toBe(false);
    expect(warmupExpired(0, 5000)).toBe(true);
  });
});
