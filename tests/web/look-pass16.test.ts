import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CASTLE_HEIGHT_FALLBACK,
  CLOUD_COUNT,
  CLOUD_HALF_DEPTH,
  CLOUD_HALF_HEIGHT,
  CLOUD_LOOK,
  COZY_GRASS,
  GRAIN_DAY,
  GRASS_DISTRICT_HUE,
  GRASS_HUE_JITTER,
  GRASS_LIGHTNESS_JITTER,
  WATER_SHIMMER_AMPLITUDE,
  cloudFrameFor,
  cloudPlacement,
  cloudSlots,
  cozyGrassColor,
  cozyGrassHsl,
  grainMask,
  linearLuma,
  orbHeightFor,
  waterShimmer,
} from "../../src/web/scene/sceneMath";
import { islandScale, fitCamera } from "../../src/web/scene/camera";
import { DAY, NIGHT, fogRange } from "../../src/web/scene/Sky";
import { HORIZON_RADIUS, horizonScaleFor } from "../../src/web/scene/Scenery";
import { WATER_RING_WIDTH } from "@core/scenery";

// Pass 1.6 look: clouds over the island, fresh cozy grass, water that melts into the fog, lighter sky grain.

const radii = fc.integer({ min: 3, max: 30 });
const times = fc.double({ min: 0, max: 50000, noNaN: true });
const castles = fc.double({ min: 2.5, max: 6, noNaN: true });

describe("clouds", () => {
  it("6 to 10 clouds float above the castle top at every moment", () => {
    expect(CLOUD_COUNT).toBeGreaterThanOrEqual(6);
    expect(CLOUD_COUNT).toBeLessThanOrEqual(10);
    expect(cloudSlots()).toHaveLength(CLOUD_COUNT);
    fc.assert(
      fc.property(radii, times, castles, fc.constantFrom(CLOUD_LOOK.white, CLOUD_LOOK.dark), (r, t, castle, look) => {
        const frame = cloudFrameFor(fitCamera(r).distance, castle);
        for (const slot of cloudSlots()) {
          const c = cloudPlacement(slot, look, t, r, islandScale(r), frame);
          expect(c.y - CLOUD_HALF_HEIGHT * c.scale).toBeGreaterThan(castle);
          expect(c.y).toBeLessThan(frame.orbHeight + 3);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("never sit on a default-camera sight line to the castle or the orb", () => {
    fc.assert(
      fc.property(radii, times, fc.constantFrom(CLOUD_LOOK.white, CLOUD_LOOK.dark), (r, t, look) => {
        const castle = CASTLE_HEIGHT_FALLBACK;
        const frame = cloudFrameFor(fitCamera(r).distance, castle);
        for (const slot of cloudSlots()) {
          const c = cloudPlacement(slot, look, t, r, islandScale(r), frame);
          const full = look.size * slot.size * Math.min(1.8, Math.max(islandScale(r), 0.8));
          const halfH = CLOUD_HALF_HEIGHT * full;
          const halfD = CLOUD_HALF_DEPTH * full;
          // Points on the castle axis from the ground to the orb. Same samples as before, but the
          // closest approach is tracked in plain arithmetic and asserted once per cloud (an expect per
          // sample made this test slow enough to time out under load).
          const orbH = orbHeightFor(castle);
          let closest = Infinity;
          for (let h = 0; h <= orbH; h += 0.5) {
            for (let y = c.y - halfH; y <= c.y + halfH; y += halfH / 4) {
              if (y <= h || y >= frame.cameraY) continue;
              const z = (frame.cameraZ * (y - h)) / (frame.cameraY - h);
              closest = Math.min(closest, Math.abs(z - c.z));
            }
          }
          expect(closest).toBeGreaterThan(halfD);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("are darker, lower, bigger and faster when cursed", () => {
    const { white, dark } = CLOUD_LOOK;
    expect(linearLuma(dark.color)).toBeLessThan(linearLuma(white.color) * 0.2);
    expect(dark.clearance).toBeLessThan(white.clearance);
    expect(dark.size).toBeGreaterThan(white.size);
    expect(dark.speed).toBeGreaterThan(white.speed * 2);
    const frame = cloudFrameFor(fitCamera(9).distance, CASTLE_HEIGHT_FALLBACK);
    const slots = cloudSlots();
    const meanY = (look: typeof white) => slots.reduce((s, slot) => s + cloudPlacement(slot, look, 0, 9, 1, frame).y, 0) / slots.length;
    expect(meanY(dark)).toBeLessThan(meanY(white));
  });

  it("stay put when time stands still (reduced motion passes t = 0)", () => {
    const frame = cloudFrameFor(fitCamera(9).distance, CASTLE_HEIGHT_FALLBACK);
    const slot = cloudSlots()[0]!;
    expect(cloudPlacement(slot, CLOUD_LOOK.white, 0, 9, 1, frame)).toEqual(cloudPlacement(slot, CLOUD_LOOK.white, 0, 9, 1, frame));
  });
});

describe("cozy grass", () => {
  it("is fresh green with small, bounded per-tile variation", () => {
    fc.assert(
      fc.property(fc.integer({ min: -40, max: 40 }), fc.integer({ min: -40, max: 40 }), fc.integer({ min: -1, max: 12 }), (q, r, d) => {
        const { h, s, l } = cozyGrassHsl({ q, r }, d);
        expect(Math.abs(h - COZY_GRASS.hue)).toBeLessThanOrEqual(GRASS_HUE_JITTER + GRASS_DISTRICT_HUE);
        expect(h).toBeGreaterThanOrEqual(90);
        expect(h).toBeLessThanOrEqual(130);
        expect(s).toBe(COZY_GRASS.saturation);
        expect(Math.abs(l - COZY_GRASS.lightness)).toBeLessThanOrEqual(GRASS_LIGHTNESS_JITTER);
        const n = parseInt(cozyGrassColor({ q, r }, d).slice(1), 16);
        const [R, G, B] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        // Green clearly leads: never the mustard of the kit texel (#c0c537, red close to green).
        expect(G).toBeGreaterThan(R * 1.4);
        expect(G).toBeGreaterThan(B * 1.4);
      }),
      { numRuns: 100 },
    );
  });
});

describe("water and horizon", () => {
  it("clear colour equals the fog colour, and the open sea ends far inside full fog", () => {
    expect(DAY.bg).toBe(DAY.fog);
    expect(NIGHT.bg).toBe(NIGHT.fog);
    for (const r of [5, 9, 20, 40]) {
      const far = fogRange(fitCamera(r + WATER_RING_WIDTH - 0.5).distance)[1];
      expect(far * 2).toBeLessThanOrEqual(HORIZON_RADIUS * horizonScaleFor(r) + 1e-9);
    }
  });

  it("shimmer is gentle and bounded", () => {
    fc.assert(
      fc.property(fc.double({ min: -200, max: 200, noNaN: true }), fc.double({ min: -200, max: 200, noNaN: true }), times, (x, z, t) => {
        expect(Math.abs(waterShimmer(x, z, t))).toBeLessThanOrEqual(WATER_SHIMMER_AMPLITUDE + 1e-9);
      }),
      { numRuns: 100 },
    );
  });
});

describe("sky grain", () => {
  it("is lighter by day and mostly masked on the bright sky, but full on the grass", () => {
    expect(GRAIN_DAY).toBeLessThan(0.06);
    expect(GRAIN_DAY * grainMask(linearLuma(DAY.bg))).toBeLessThanOrEqual(0.06 * 0.15);
    expect(grainMask(linearLuma(cozyGrassColor({ q: 0, r: 0 })))).toBe(1);
  });
});
