// Task 23.19 (spooky pass A polish): thin rain, softer low fog, subtler splashes. Pure parts only.
// **Validates: Requirements 7.10, 18.1**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  NEAR_FADE_END, NEAR_FADE_START, SPLASH_BRIGHTNESS, SPLASH_MAX_RADIUS, SPLASH_MIN_RADIUS, SPLASH_PERIOD_S, STREAK_MAX_PX, STREAK_MIN_PX,
  nearFade, splashPose, streakWidthPx,
} from "../../src/web/scene/rainMath";
import { FOG_PUFF_PEAK_ALPHA, FOG_PUFFS, FOG_TOP, fogNearFade, fogPuffs, puffProfile, puffVertical } from "../../src/web/scene/fogMath";
import { particleBudget } from "../../src/web/scene/lifeMath";
import { QUALITY_TIERS } from "../../src/web/state/quality";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

describe("thin rain streaks", () => {
  it("Feature: haunted-chronicle, Property 23.19a: a streak is never wider than 2 px, and never thinner than 0.6 px", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.001, max: 0.2, noNaN: true }),
        fc.double({ min: 0.01, max: 500, noNaN: true }),
        fc.double({ min: 20, max: 100, noNaN: true }),
        fc.double({ min: 200, max: 4000, noNaN: true }),
        (w, d, fov, h) => {
          const px = streakWidthPx(w, d, fov, h);
          expect(px).toBeLessThanOrEqual(STREAK_MAX_PX + 1e-9);
          expect(px).toBeGreaterThanOrEqual(STREAK_MIN_PX - 1e-9);
        },
      ),
      { numRuns: 200 },
    );
  });
  it("a far streak is held at the minimum width and a near one at the maximum", () => {
    expect(streakWidthPx(0.03, 400, 50, 720)).toBe(STREAK_MIN_PX);
    expect(streakWidthPx(0.03, 0.3, 50, 720)).toBe(STREAK_MAX_PX);
    expect(streakWidthPx(0.03, 20, 50, 720)).toBeGreaterThan(STREAK_MIN_PX); // a normal distance keeps its natural width
  });
  it("near fade is 0 at or below 1.5, 1 at or beyond 6, and never decreases", () => {
    expect(NEAR_FADE_START).toBe(1.5);
    expect(NEAR_FADE_END).toBe(6);
    expect(nearFade(0)).toBe(0);
    expect(nearFade(1.5)).toBe(0);
    expect(nearFade(6)).toBe(1);
    expect(nearFade(50)).toBe(1);
    let prev = 0;
    for (let d = 0; d <= 10; d += 0.05) {
      const f = nearFade(d);
      expect(f).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = f;
    }
  });
  it("the rain shader uses the same constants and fades the splash rings too", () => {
    const rain = read("src/web/scene/Rain.tsx");
    expect(rain).toContain("STREAK_MIN_PX.toFixed(2)");
    expect(rain).toContain("STREAK_MAX_PX.toFixed(2)");
    expect(rain).toContain("smoothstep(${NEAR_FADE_START.toFixed(1)}, ${NEAR_FADE_END.toFixed(1)}");
    expect(rain).toContain("diffuseColor.a *= vNearFade");
    expect(rain).toMatch(/pxScale\.value = projectionScalePx/);
    expect(rain).toMatch(/SPLASH_BRIGHTNESS \* near/);
  });
});

describe("subtler splash rings", () => {
  it("are half the size, 40% as bright, and live 0.6 times as long (old 0.3 / 0.8 / 0.7 s)", () => {
    expect(SPLASH_MAX_RADIUS).toBeCloseTo(0.3 * 0.5, 9);
    expect(SPLASH_MIN_RADIUS).toBeCloseTo(0.04 * 0.5, 9);
    expect(SPLASH_BRIGHTNESS).toBeCloseTo(0.8 * 0.4, 9);
    expect(SPLASH_PERIOD_S).toBeCloseTo(0.7 * 0.6, 9);
  });
  it("fade as (1 - age)^2, between 0 and 1, where age follows the ring radius", () => {
    const out = { x: 0, z: 0, radius: 0, fade: 0 };
    for (let j = 0; j < 40; j++) for (const t of [0, 0.13, 0.31, 0.77]) {
      splashPose(j, t, 10, out);
      const age = (out.radius - SPLASH_MIN_RADIUS) / SPLASH_MAX_RADIUS;
      expect(out.fade).toBeCloseTo((1 - age) ** 2, 9);
      expect(out.fade).toBeGreaterThanOrEqual(0);
      expect(out.fade).toBeLessThanOrEqual(1);
    }
  });
});

describe("softer, lower ground fog", () => {
  it("tops out at 0.5 and every puff stays under it", () => {
    expect(FOG_TOP).toBeLessThanOrEqual(0.5 + 1e-9);
    for (const p of fogPuffs(FOG_PUFFS.high, 18)) expect(p.y + p.height / 2).toBeLessThanOrEqual(FOG_TOP);
  });
  it("puff alpha falls smoothly from 1 at the centre to 0 at the rim with no hard edge", () => {
    expect(puffProfile(0)).toBe(1);
    expect(puffProfile(1)).toBe(0);
    expect(puffProfile(1.5)).toBe(0);
    let prev = 1;
    for (let r = 0; r <= 1; r += 0.01) {
      const a = puffProfile(r);
      expect(a).toBeLessThanOrEqual(prev + 1e-12);
      prev = a;
    }
    const e = 1e-3;
    expect((puffProfile(1 - e) - puffProfile(1)) / e).toBeLessThan(0.01); // slope ~0 at the rim
    expect(puffProfile(0.9)).toBeLessThan(0.1); // no bright rim
  });
  it("thins toward the top of a puff", () => {
    expect(puffVertical(0)).toBe(1);
    expect(puffVertical(1)).toBeLessThan(0.5);
    expect(puffVertical(0.3)).toBeGreaterThan(puffVertical(0.7));
  });
  it("has a lower per-puff peak alpha than before (old 0.55 x 0.85 = 0.4675)", () => {
    expect(FOG_PUFF_PEAK_ALPHA).toBeLessThan(0.4675 * 0.6);
    expect(read("src/web/scene/GroundFog.tsx")).toContain("opacity: FOG_OPACITY, depthTest: true, depthWrite: false");
  });
  it("fades puffs out near the camera: 0 within 2 units, 1 beyond 7, monotonic", () => {
    expect(fogNearFade(0)).toBe(0);
    expect(fogNearFade(2)).toBe(0);
    expect(fogNearFade(7)).toBe(1);
    expect(fogNearFade(30)).toBe(1);
    let prev = 0;
    for (let d = 0; d <= 9; d += 0.1) {
      expect(fogNearFade(d)).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = fogNearFade(d);
    }
  });
  it("keeps the puff counts within the caps, low about a third of high", () => {
    expect(FOG_PUFFS.high).toBe(300);
    expect(FOG_PUFFS.low / FOG_PUFFS.high).toBeCloseTo(1 / 3, 2);
    for (const t of QUALITY_TIERS) expect(FOG_PUFFS[t]).toBeLessThanOrEqual(300);
  });
  it("Cozy has no fog or rain, and reduced motion has no rain particles", () => {
    const scene = read("src/web/scene/VillageScene.tsx");
    expect(scene).toMatch(/view\.ambience === "night" && <GroundFog/);
    expect(scene).toMatch(/view\.ambience === "night" && <Rain/);
    const b = particleBudget("high", true);
    expect(b.rain + b.splashes).toBe(0);
  });
});
