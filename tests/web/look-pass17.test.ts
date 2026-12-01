// Pass 1.7 look (task 17.9): cursed clouds above the castle, a readable night, clearer lightning.
// **Validates: Requirements 7.10, 12.4, 18.2**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CASTLE_HEIGHT_FALLBACK, CLOUD_HALF_HEIGHT, CLOUD_HALF_WIDTH, CLOUD_LOOK, FREED_POOL_MAX,
  cloudFrameFor, cloudPlacement, cloudSlots, glowDiscRadius, glowLightFor, linearLuma, moonPosition,
} from "../../src/web/scene/sceneMath";
import { fitCamera, islandScale } from "../../src/web/scene/camera";
import { DAY, NIGHT, NIGHT_FILL, NIGHT_RIM, extraLightsFor } from "../../src/web/scene/Sky";
import { CLOUD_NIGHT_COLOR, CLOUD_NIGHT_OPACITY } from "../../src/web/state/dawn";
import { FLASH_EXPOSURE_MAX, FLASH_MAX, STRIKE_GAP_MIN_MS, flashBoost } from "../../src/web/scene/weather";
import { NIGHT_DARK, NIGHT_HOUSE_DARK, NIGHT_HOUSE_LIT, NIGHT_HOUSE_SICK } from "../../src/web/scene/tint";
const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const; };
describe("cursed clouds", () => {
  it("sit at least as high above the measured castle as the cozy clouds, at every moment", () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 30 }), fc.double({ min: 0, max: 50000, noNaN: true }), fc.double({ min: 2.5, max: 6, noNaN: true }), (r, t, castle) => {
        const frame = cloudFrameFor(fitCamera(r).distance, castle);
        for (const slot of cloudSlots()) {
          const full = CLOUD_LOOK.dark.size * slot.size * Math.min(1.8, Math.max(islandScale(r), 0.8));
          const c = cloudPlacement(slot, CLOUD_LOOK.dark, t, r, islandScale(r), frame);
          expect(c.y - CLOUD_HALF_HEIGHT * full).toBeGreaterThanOrEqual(castle + CLOUD_LOOK.white.clearance);
        }
      }),
      { numRuns: 100 },
    );
    expect(CLOUD_LOOK.dark.clearance).toBeGreaterThanOrEqual(CLOUD_LOOK.white.clearance);
  });
  it("are dark blue-grey (not black), soft and partly see-through, and faster than cozy", () => {
    const { dark, white } = CLOUD_LOOK;
    const [r, g, b] = rgb(dark.color);
    expect(b).toBeGreaterThan(r);
    expect(linearLuma(dark.color)).toBeGreaterThan(0.03);
    expect(dark.opacity).toBeGreaterThanOrEqual(0.45);
    expect(dark.opacity).toBeLessThanOrEqual(0.6);
    expect(dark.speed).toBeGreaterThan(white.speed);
    expect(CLOUD_NIGHT_COLOR).toBe(dark.color);
    expect(CLOUD_NIGHT_OPACITY).toBe(dark.opacity);
    expect(g).toBeGreaterThan(0);
  });
  it("never hide the moon from the default camera", () => {
    for (const r of [3, 5, 9, 15, 25]) {
      const fit = fitCamera(r);
      const cam = fit.position;
      const m = moonPosition(r, Math.max(r, 1) / 9);
      const frame = cloudFrameFor(fit.distance, CASTLE_HEIGHT_FALLBACK);
      for (let t = 0; t < 300; t += 2) {
        for (const s of cloudSlots()) {
          const c = cloudPlacement(s, CLOUD_LOOK.dark, t, r, islandScale(r), frame);
          const u = (c.z - cam[2]) / (m[2] - cam[2]);
          if (u <= 0 || u >= 1) continue;
          const x = cam[0] + (m[0] - cam[0]) * u, y = cam[1] + (m[1] - cam[1]) * u;
          const inside = Math.abs(x - c.x) < CLOUD_HALF_WIDTH * c.scale && Math.abs(y - c.y) < CLOUD_HALF_HEIGHT * c.scale;
          expect(inside).toBe(false);
        }
      }
    }
  });
});
describe("readable night", () => {
  it("adds a cool fill and a cool rim light from the far side in cursed only; cozy and the cursed palette are unchanged", () => {
    expect(extraLightsFor("day")).toEqual([]);
    const night = extraLightsFor("night");
    expect(night).toContain(NIGHT_RIM);
    expect(NIGHT_RIM.pos[2]).toBeLessThan(0); // the camera sits at +z
    for (const l of night) { const [r, , b] = rgb(l.color); expect(b).toBeGreaterThan(r); }
    expect(DAY).toMatchObject({ sunIntensity: 3.0, hemiIntensity: 1.2, exposure: 1.05 });
    expect(NIGHT).toMatchObject({ hemiSky: "#2b4a50", fog: "#050e10", exposure: 0.88 });
    // Task 23.18 (x0.85 on purpose): fill 0.9 -> 0.765, rim 1.3 -> 1.105.
    expect(NIGHT_FILL.intensity).toBeCloseTo(0.765, 9);
    expect(NIGHT_RIM.intensity).toBeCloseTo(1.105, 9);
  });
  it("tints night houses desaturated but light enough to keep roof colours", () => {
    for (const hex of [NIGHT_HOUSE_DARK, NIGHT_HOUSE_LIT, NIGHT_HOUSE_SICK]) {
      expect(linearLuma(hex)).toBeGreaterThan(linearLuma(NIGHT_DARK) * 2.5);
      expect(linearLuma(hex)).toBeLessThan(0.6);
    }
  });
  it("keeps freed lantern pools small and bounded however big the district", () => {
    for (const radius of [2.4, 5, 12, 40]) {
      expect(glowLightFor("freed", radius).distance).toBeLessThanOrEqual(FREED_POOL_MAX + 0.6);
      expect(glowDiscRadius("freed", radius)).toBeLessThanOrEqual(FREED_POOL_MAX);
    }
  });
});
describe("lightning boost", () => {
  it("is clearly visible at the peak but never a white-out", () => {
    expect(FLASH_MAX).toBeCloseTo(0.7);
    expect(STRIKE_GAP_MIN_MS).toBe(15000);
    const peak = flashBoost(FLASH_MAX);
    expect(peak.light).toBeGreaterThan(1);
    expect(peak.exposure).toBeLessThanOrEqual(FLASH_EXPOSURE_MAX);
    expect(NIGHT.exposure * peak.exposure).toBeLessThan(1.2);
    expect(flashBoost(10)).toEqual(peak);
    expect(flashBoost(0)).toEqual({ light: 0, hemi: 0, tint: 0, exposure: 1 });
  });
});
