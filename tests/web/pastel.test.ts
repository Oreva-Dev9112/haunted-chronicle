import { describe, expect, it } from "vitest";
import { pastelColor } from "../../src/web/scene/Citizen";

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
