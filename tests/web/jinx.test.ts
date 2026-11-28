import { describe, expect, it } from "vitest";
import { isJinxTransition, revealTiming } from "../../src/web/state/jinx";
import { prefersReducedMotion } from "../../src/web/state/reducedMotion";

describe("jinx transition", () => {
  it("fires only for a live null to number change", () => {
    expect(isJinxTransition(null, 3)).toBe(true);
    expect(isJinxTransition(undefined, 3)).toBe(false); // page loaded after the curse
    expect(isJinxTransition(undefined, null)).toBe(false);
    expect(isJinxTransition(null, null)).toBe(false);
    expect(isJinxTransition(3, 5)).toBe(false);
    expect(isJinxTransition(3, null)).toBe(false);
  });
  it("uses a shorter fade path with reduced motion", () => {
    expect(revealTiming(true).endMs).toBeLessThan(revealTiming(false).endMs);
  });
  it("reads prefers-reduced-motion", () => {
    expect(prefersReducedMotion({ matchMedia: () => ({ matches: true }) } as unknown as Window)).toBe(true);
    expect(prefersReducedMotion(undefined)).toBe(false);
  });
});
