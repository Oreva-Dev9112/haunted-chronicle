import { describe, expect, it } from "vitest";
import { FACE_TEXTURE_LIMIT, bodyColor, pastelColor } from "../../src/web/scene/Citizen";

describe("bodyColor", () => {
  it("is the seed's pastel hue, 10-15% darker", () => {
    for (const seed of [0, 7, 12345, 99999]) {
      const p = pastelColor(seed);
      const b = bodyColor(seed);
      expect(b.hue).toBe(p.hue);
      expect(b.saturation).toBe(p.saturation);
      expect(b.lightness / p.lightness).toBeGreaterThanOrEqual(0.85);
      expect(b.lightness / p.lightness).toBeLessThanOrEqual(0.9);
    }
    // Face textures are shared by expression only.
    expect(FACE_TEXTURE_LIMIT).toBe(6);
  });
});

describe("pastelColor", () => {
  it("is deterministic and pastel", () => {
    const a = pastelColor(12345);
    expect(pastelColor(12345)).toEqual(a);
    expect(a.saturation).toBe(55);
    expect(a.lightness).toBe(75);
    expect(a.css).toBe(`hsl(${a.hue}, 55%, 75%)`);
  });
  it("spreads seeds over a bounded set of hues", () => {
    const hues = new Set<number>();
    for (let s = 0; s < 2000; s++) {
      const h = pastelColor(s).hue;
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
      hues.add(h);
    }
    expect(hues.size).toBeGreaterThan(12);
    expect(hues.size).toBeLessThanOrEqual(24);
  });
});
