// Task 23.18 (spooky pass A fixes): base drizzle, visible ground fog, darker night, localhost rain flag.
// **Validates: Requirements 7.10, 8.5, 18.1**
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveWorldState } from "@core/world";
import { cozyView, cursedView } from "@core/view";
import type { Snapshot } from "@core/types";
import { particleBudget } from "../../src/web/scene/lifeMath";
import { RAIN_CAP, RAIN_FLOOR, activeDrops, rainStrength, rainTarget, wetness } from "../../src/web/scene/rainMath";
import { parseRainOverride } from "../../src/web/state/rainOverride";
import { FOG_PUFFS, FOG_TOP, centreFogCap, fogDensityAt, fogLanesFrom, fogPose, fogPuffs, NO_LANES } from "../../src/web/scene/fogMath";
import { MIN_HOUSE_HEIGHT } from "../../src/web/scene/sceneMath";
import { horizonFadeMix, horizonFadeRange } from "../../src/web/scene/horizonFade";
import { NIGHT, NIGHT_FILL, NIGHT_RIM, NIGHT_LIGHT_SCALE } from "../../src/web/scene/Sky";
import { dawnSky } from "../../src/web/state/dawn";
import { CASTLE_EYE } from "../../src/web/scene/CursedMarkers";
import { MAX_GLOW_IRRADIANCE } from "../../src/web/scene/sceneMath";
import { windAt } from "../../src/web/scene/wind";
import { QUALITY_TIERS } from "../../src/web/state/quality";

const root = join(import.meta.dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

function world(files: number, sick: number) {
  const snapshot: Snapshot = {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % 4}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  const w = deriveWorldState(snapshot, null, { nowMs: 0 }).world;
  return { ...w, phase: "cursed" as const, citizens: w.citizens.map((c, i) => ({ ...c, sick: i < sick })) };
}

describe("base drizzle (floor)", () => {
  it("is at least 0.25 in the cursed, not finished view even with no sick file, and 0 in Cozy and when finished", () => {
    for (const files of [1, 12, 80]) {
      const w = world(files, 0);
      expect(rainTarget(cursedView(w))).toBeGreaterThanOrEqual(0.25);
      expect(rainTarget(cozyView(w))).toBe(0);
      expect(rainTarget(cursedView({ ...w, finished: true }))).toBe(0);
      expect(rainTarget(cozyView(world(files, files)))).toBe(0);
    }
  });
  it("adds sick files on top, monotonic, strictly rising to the unchanged cap", () => {
    let prev = rainStrength(0, 100);
    expect(prev).toBe(RAIN_FLOOR);
    for (let n = 1; n <= 12; n++) {
      const s = rainStrength(n, 100);
      if (prev < RAIN_CAP) expect(s).toBeGreaterThan(prev);
      else expect(s).toBe(RAIN_CAP);
      prev = s;
    }
    expect(rainStrength(12, 100)).toBe(RAIN_CAP);
    expect(rainStrength(400, 500)).toBe(RAIN_CAP);
  });
  it("turns the wet look fully on at the base drizzle (wetness keys off strength > 0, not the sick count)", () => {
    expect(wetness(0)).toBe(0);
    expect(wetness(RAIN_FLOOR)).toBe(1);
    expect(wetness(rainTarget(cursedView(world(30, 0))))).toBe(1);
  });
  it("keeps about a third of the raindrops on the low tier at the floor strength, and none under reduced motion", () => {
    const high = activeDrops(RAIN_FLOOR, particleBudget("high", false).rain);
    const low = activeDrops(RAIN_FLOOR, particleBudget("low", false).rain);
    expect(low / high).toBeCloseTo(1 / 3, 1);
    for (const tier of QUALITY_TIERS) expect(particleBudget(tier, true).rain).toBe(0);
  });
});

describe("parseRainOverride", () => {
  it("reads 0..1 on localhost hosts", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(parseRainOverride("?rain=0.5", host)).toBe(0.5);
      expect(parseRainOverride("?rain=0", host)).toBe(0);
      expect(parseRainOverride("?quality=low&rain=1", host)).toBe(1);
    }
  });
  it("clamps out-of-range values", () => {
    expect(parseRainOverride("?rain=7", "localhost")).toBe(1);
    expect(parseRainOverride("?rain=-2", "localhost")).toBe(0);
  });
  it("ignores missing, empty and invalid values", () => {
    for (const q of ["", "?rain", "?rain=", "?rain=abc", "?rain=NaN", "?rain=Infinity", "?rain=%20"]) expect(parseRainOverride(q, "localhost")).toBeNull();
  });
  it("is ignored on any other host", () => {
    for (const host of ["example.com", "192.168.1.5", "localhost.evil.test", "", "0.0.0.0"]) expect(parseRainOverride("?rain=1", host)).toBeNull();
  });
  it("only affects the cursed, not finished view", () => {
    const w = world(20, 0);
    expect(rainTarget(cursedView(w), 0.9)).toBe(0.9);
    expect(rainTarget(cursedView(w), 0)).toBe(0);
    expect(rainTarget(cozyView(w), 0.9)).toBe(0);
    expect(rainTarget(cursedView({ ...w, finished: true }), 0.9)).toBe(0);
  });
  it("is not part of the demo bundle (only checked when dist/demo has been built)", () => {
    const dir = join(root, "dist", "demo");
    if (!existsSync(dir)) return; // no demo build here: nothing to check
    const js: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name.endsWith(".js")) js.push(join(d, e.name));
      }
    };
    walk(dir);
    for (const f of js) {
      const text = readFileSync(f, "utf8");
      expect(text).not.toContain('get("rain")');
      expect(text).not.toContain("parseRainOverride");
    }
  });
});

describe("ground fog layer", () => {
  const land = 20;
  // One lane along +x through the middle ring (r01 0.4 to 0.9) with a junction at each end.
  const lanes = fogLanesFrom([[[8, 0], [12, 0], [18, 0]]]);
  it("is thicker toward the outer ring than in the middle, and thin at the centre", () => {
    expect(fogDensityAt(0, 19, land)).toBeGreaterThan(fogDensityAt(0, 6, land) * 2);
    expect(fogDensityAt(0, 1, land, lanes)).toBeLessThanOrEqual(centreFogCap(0.05) + 1e-9);
    expect(centreFogCap(0)).toBeLessThanOrEqual(0.25);
  });
  it("pools along lanes and at their junctions, more than the same ring away from them", () => {
    expect(fogDensityAt(12, 0.2, land, lanes)).toBeGreaterThan(fogDensityAt(0.2, 12, land, lanes) + 0.2);
    expect(fogDensityAt(18, 0, land, lanes)).toBeGreaterThanOrEqual(fogDensityAt(18, 3, land, lanes));
    expect(fogDensityAt(12, 0, land, NO_LANES)).toBeLessThan(fogDensityAt(12, 0, land, lanes));
  });
  it("places the puffs by that profile: more near the rim and the lane than the middle", () => {
    const puffs = fogPuffs(FOG_PUFFS.high, land, lanes);
    expect(puffs).toHaveLength(FOG_PUFFS.high);
    const inner = puffs.filter((p) => p.r01 < 0.3).length;
    const outer = puffs.filter((p) => p.r01 > 0.8).length;
    expect(outer).toBeGreaterThan(inner * 3);
    const nearLane = puffs.filter((p) => p.r01 > 0.3 && p.r01 < 0.7 && Math.abs(p.z) < 1.2 && p.x > 0).length;
    const mirrored = puffs.filter((p) => p.r01 > 0.3 && p.r01 < 0.7 && Math.abs(p.z) < 1.2 && p.x < 0).length;
    expect(nearLane).toBeGreaterThan(mirrored);
  });
  it("stays at or under door height, below the lowest roof, and the count is bounded", () => {
    expect(FOG_TOP).toBeGreaterThanOrEqual(0.4);
    expect(FOG_TOP).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(FOG_TOP).toBeLessThan(MIN_HOUSE_HEIGHT);
    for (const p of fogPuffs(FOG_PUFFS.high, land, lanes)) {
      expect(p.y - p.height / 2).toBeGreaterThanOrEqual(0);
      expect(p.y + p.height / 2).toBeLessThanOrEqual(FOG_TOP);
    }
    for (const tier of QUALITY_TIERS) {
      expect(FOG_PUFFS[tier]).toBeGreaterThan(0);
      expect(FOG_PUFFS[tier]).toBeLessThanOrEqual(400);
    }
  });
  it("uses a third of the puffs on the low tier", () => {
    expect(FOG_PUFFS.low / FOG_PUFFS.high).toBeCloseTo(1 / 3, 2);
    expect(fogPuffs(FOG_PUFFS.low, land, lanes)).toHaveLength(FOG_PUFFS.low);
  });
  it("is deterministic and, with reduced motion (time 0, no wind), static", () => {
    expect(fogPuffs(50, land, lanes)).toEqual(fogPuffs(50, land, lanes));
    const p = fogPuffs(5, land, lanes)[0]!;
    const still = windAt(1234, 0, 0, "cursed", true);
    expect(still.strength).toBe(0);
    const a = fogPose(p, 0, still, { x: 0, z: 0, scale: 1 });
    const b = fogPose(p, 0, windAt(99999, 0, 0, "cursed", true), { x: 0, z: 0, scale: 1 });
    expect(a).toEqual(b);
    expect(a.scale).toBeGreaterThan(0.3); // still visible
    const moving = fogPose(p, 30, windAt(30000, 0, 0, "cursed"), { x: 0, z: 0, scale: 1 });
    expect(moving.x === a.x && moving.z === a.z).toBe(false);
  });
  it("is mounted only in the cursed (night) view and holds still under reduced motion", () => {
    const scene = read("src/web/scene/VillageScene.tsx");
    expect(scene).toMatch(/view\.ambience === "night" && <GroundFog/);
    expect(read("src/web/scene/GroundFog.tsx")).toMatch(/reduced \? 0 : clock\.elapsedTime/);
  });
});

describe("darker night", () => {
  it("fades the open sea to the sky colour, which equals the fog colour, only past the water ring", () => {
    expect(NIGHT.bg).toBe(NIGHT.fog);
    expect(dawnSky(NIGHT.bg, 0)).toEqual({ top: NIGHT.fog, bottom: NIGHT.fog });
    for (const r of [4, 9, 20]) {
      const [a, b] = horizonFadeRange(r);
      expect(a).toBeGreaterThan(2 * r);
      expect(horizonFadeMix(a - 0.01, a, b)).toBe(0);
      expect(horizonFadeMix(b, a, b)).toBe(1);
      expect(horizonFadeMix((a + b) / 2, a, b)).toBeGreaterThan(0.4);
      expect(horizonFadeMix((a + b) / 2, a, b)).toBeLessThan(0.6);
    }
    const src = read("src/web/scene/Scenery.tsx");
    expect(src).toMatch(/if \(tint\) \{[^}]*patchHorizonNight/); // cursed only: the Cozy sea has no tint
  });
  it("lowers the sum of the scene lights by 15% (within 1%)", () => {
    const old = 2.0 + 0.64 + 0.9 + 1.3;
    const now = NIGHT.sunIntensity + NIGHT.hemiIntensity + NIGHT_FILL.intensity + NIGHT_RIM.intensity;
    expect(NIGHT_LIGHT_SCALE).toBe(0.85);
    expect(now / old).toBeGreaterThan(0.84);
    expect(now / old).toBeLessThan(0.86);
    expect(NIGHT.exposure).toBe(0.88); // exposure untouched, so emissive things need no compensation
  });
  it("keeps lantern, window, castle eye and candle brightness as they were", () => {
    expect(CASTLE_EYE.glow).toBe(6);
    expect(MAX_GLOW_IRRADIANCE).toBe(3);
    const markers = read("src/web/scene/CursedMarkers.tsx");
    expect(markers).toContain("EYE_BASE.clone().multiplyScalar(3.5), toneMapped: false");
    const atmos = read("src/web/scene/CursedAtmosphere.tsx");
    expect(atmos).toContain("opacity: 0.9, toneMapped: false"); // windows
    expect(atmos).toContain('color="#b62918" intensity={0.55} distance={1.45}'); // sick window lights
    expect(atmos).toContain('color="#ff8a2b" intensity={0.55} distance={2.2}'); // graveyard candles
    expect(read("src/web/scene/FreedDecor.tsx")).toContain("emissiveIntensity: 0.6");
  });
});
