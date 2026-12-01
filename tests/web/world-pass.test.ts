import { describe, expect, it } from "vitest";
import { NIGHT, REFERENCE_DISTANCE, fogRange } from "../../src/web/scene/Sky";
import { TILT_BLUR_CLOSE, TILT_BLUR_WIDE, TILT_FEATHER, TILT_FOCUS_AREA } from "../../src/web/scene/sceneMath";
import { qualityFlags } from "../../src/web/state/quality";
import { borderTransform, modelTransform } from "../../src/web/scene/WorldDetails";

// Exact cursed palette for the cold moonlit pass. Warm point lights live in Freed Districts only.
describe("visual pass lighting and composition constants", () => {
  it("keeps the cursed world on the exact cold moon, hemisphere, fog and exposure values", () => {
    expect(NIGHT).toEqual({
      // Clear colour equals the fog colour so the far sea meets the sky without a band (17.6).
      // Task 23.17 (spooky pass A) deepened the night on purpose: bg/fog #0a1717 -> #050e10, sun 2.15 -> 2.0,
      // hemiSky #31565b -> #2b4a50, hemiGround #07110f -> #050b0a, hemiIntensity 0.72 -> 0.64, exposure 0.92 -> 0.88.
      // Task 23.18 lowered the scene light 15% on purpose: sun 2.0 -> 1.7, hemiIntensity 0.64 -> 0.544 (exposure unchanged).
      bg: "#050e10",
      fog: "#050e10",
      sun: "#b8d8d2",
      sunIntensity: 1.7,
      sunPos: [-18, 26, -14],
      hemiSky: "#2b4a50",
      hemiGround: "#050b0a",
      hemiIntensity: 0.544,
      exposure: 0.88,
    });
    expect(fogRange(REFERENCE_DISTANCE)).toEqual([42, 100]);
  });

  it("uses a broad sharp centre with gentle top and bottom blur", () => {
    expect(TILT_FOCUS_AREA).toBe(0.42);
    expect(TILT_FEATHER).toBe(0.07);
    expect(TILT_BLUR_WIDE).toBe(0.055);
    expect(TILT_BLUR_CLOSE).toBe(0.002);
  });

  it("keeps paths, borders and the courtyard in low quality while disabling costly effects", () => {
    expect(qualityFlags("low")).toEqual({
      ssao: false,
      bloom: false,
      tiltShift: false,
      grain: false,
      vignette: false,
      outline: "hull",
    });
    const border = borderTransform({ districtId: "src", kind: "fence", model: 34, tile: { q: 2, r: -1 }, edge: 0, scale: 0.42 });
    const gate = modelTransform({ kind: "archGate", model: 46, tile: { q: 0, r: 2 }, rotation: 0, scale: 0.42 });
    for (const value of [...Object.values(border), ...Object.values(gate)]) expect(Number.isFinite(value)).toBe(true);
  });
});
