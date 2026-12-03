// Task 23.17 (spooky pass A): rain, darker night, meaningful lightning, storm sound. Pure parts only.
// **Validates: Requirements 7.10, 8.5, 18.1, 18.2**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { deriveWorldState } from "@core/world";
import { cozyView, cursedView, type VillageViewModel } from "@core/view";
import type { Snapshot } from "@core/types";
import { QUALITY_TIERS } from "../../src/web/state/quality";
import { HIGH_BUDGET, hash01, PARTICLE_CAP, RAIN_CAP, budgetTotal, particleBudget, rainTotal } from "../../src/web/scene/lifeMath";
import {
  RAIN_CAP as STRENGTH_CAP, RAIN_FLOOR, RAIN_FULL_SICK, RAIN_MIN, SPLASH_PERIOD_S, WET_PATH_ROUGHNESS, activeDrops, activeSplashes, cloudParting, dropBases, dropPose,
  rainSlant, rainStrength, rainTarget, rainWithDawn, sickCountOf, splashPose, stepRain, wetness,
} from "../../src/web/scene/rainMath";
import {
  FLASH_CAP, FLASH_WINDOW_MS, MAX_SICK_STRIKES_PER_UPDATE, SICK_STRIKE_MAX_OFFSET, SOFT_FALL_MS, SOFT_PEAK, SOFT_RISE_MS, STRIKE_FLOOR_MS, StormDirector,
  THUNDER_FAR_DIST, deepThunder, detectNewlySick, eyeFlareAt, limitFlashes, newStormFrame, nextRandomStrikeMs, placeStrike, sickStrikePoint, softGlowAt,
  strikeGapRange, thunderDelayMs, thunderLoudness, windowFlashAt, type Strike,
} from "../../src/web/scene/strikes";
import { FLASH_MAX, STORM_SEED, strikeTimeMs } from "../../src/web/scene/weather";
import { stormActive } from "../../src/web/state/storm";
import { NIGHT, DAY } from "../../src/web/scene/Sky";
import { CLOUD_LOOK, linearLuma } from "../../src/web/scene/sceneMath";
import { CLOUD_NIGHT_COLOR, CLOUD_NIGHT_OPACITY, dawnLook, dawnSky } from "../../src/web/state/dawn";
import { FOG_PUFFS, edgeFogDensity, fogPose, fogPuffs } from "../../src/web/scene/fogMath";
import { WIND_MIN, windAt } from "../../src/web/scene/wind";
import { createStormAudio, rainTargets, windTargets } from "../../src/web/audio/storm";

// ---- Fixtures ---------------------------------------------------------------------------------
function ws(files: number, sick: ReadonlySet<number>) {
  const snapshot: Snapshot = {
    projectName: "p",
    files: Array.from({ length: files }, (_, i) => ({ path: `src/f${i % 4}/file${i}.ts` })),
    omittedFileCount: 0,
    importEdges: [],
    tasks: [],
    testFailures: [],
    secretFindings: [],
  };
  const world = deriveWorldState(snapshot, null, { nowMs: 0 }).world;
  return { ...world, phase: "cursed" as const, citizens: world.citizens.map((c, i) => ({ ...c, sick: sick.has(i) })) };
}
const set = (...ids: number[]) => new Set(ids);
const cursedWith = (files: number, ...sick: number[]): VillageViewModel => cursedView(ws(files, set(...sick)));

// ---- 1. Rain ----------------------------------------------------------------------------------
describe("rainStrength", () => {
  it("has a base drizzle of at least 0.25 with no sick file (task 23.18; was 0 in 23.17)", () => {
    expect(RAIN_FLOOR).toBe(0.25);
    for (const files of [0, 1, 5, 100, 500]) expect(rainStrength(0, files)).toBeGreaterThanOrEqual(0.25);
    expect(rainStrength(-3, 10)).toBe(RAIN_FLOOR);
    expect(rainStrength(Number.NaN, 10)).toBe(RAIN_FLOOR);
  });
  it("is monotonic in the sick count and stays in [floor, cap]", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 600 }), fc.integer({ min: 0, max: 600 }), (files, a) => {
        let prev = 0;
        for (let n = 0; n <= Math.min(a, files) + 1; n++) {
          const s = rainStrength(n, files);
          expect(s).toBeGreaterThanOrEqual(prev);
          expect(s).toBeLessThanOrEqual(STRENGTH_CAP);
          expect(s).toBeGreaterThanOrEqual(RAIN_FLOOR);
          if (n > 0) expect(s).toBeGreaterThan(RAIN_FLOOR + 0.75 * (RAIN_MIN - 1e-9));
          prev = s;
        }
      }),
      { numRuns: 100 },
    );
  });
  it("is a light rain for a few (0.25 + 0.75 x the old curve), heavy for many, and saturates at the cap", () => {
    expect(rainStrength(1, 100)).toBeCloseTo(0.4, 1);
    expect(rainStrength(3, 100)).toBeCloseTo(0.52, 1);
    expect(rainStrength(6, 100)).toBeCloseTo(0.71, 1);
    expect(rainStrength(0, 100)).toBeLessThan(rainStrength(1, 100));
    expect(rainStrength(RAIN_FULL_SICK, 100)).toBe(STRENGTH_CAP);
    expect(rainStrength(500, 1000)).toBe(STRENGTH_CAP);
    expect(rainStrength(1, 100)).toBeLessThan(rainStrength(6, 100));
  });
  it("follows the cursed view's sick Citizens only, and stops when finished", () => {
    const v = cursedWith(40, 0, 1, 2);
    expect(sickCountOf(v)).toBe(3);
    expect(rainTarget(v)).toBe(rainStrength(3, 40));
    expect(rainTarget(cursedWith(40))).toBe(RAIN_FLOOR); // the base drizzle with no sick file
    expect(rainTarget(cozyView(ws(40, set(0, 1, 2))))).toBe(0); // the Cozy view never sees the floor
    expect(rainTarget(cozyView(ws(40, set())))).toBe(0);
    expect(rainTarget({ ...v, finished: true })).toBe(0);
    expect(rainTarget(cursedView({ ...ws(40, set(0, 1, 2)), finished: true }))).toBe(0);
  });
  it("eases up fast and down slowly without overshoot, and fades out with the dawn", () => {
    expect(stepRain(0, 0.8, 100)).toBeGreaterThan(0);
    expect(stepRain(0, 0.8, 1e6)).toBe(0.8);
    expect(stepRain(0.8, 0, 1e6)).toBe(0);
    expect(0.8 - stepRain(0.8, 0, 100)).toBeLessThan(stepRain(0, 0.8, 100));
    expect(rainWithDawn(0.7, 0)).toBe(0.7);
    expect(rainWithDawn(0.7, 1)).toBe(0);
    let prev = 1;
    for (let d = 0; d <= 1; d += 0.05) {
      const r = rainWithDawn(1, d);
      expect(r).toBeLessThanOrEqual(prev + 1e-12);
      prev = r;
    }
  });
});

describe("rain streaks, splashes, wetness and clouds", () => {
  it("slant follows the shared wind and the streak path leans downwind", () => {
    expect(rainSlant(0.6)).toBeLessThan(rainSlant(1));
    const wind = windAt(1234, 0, 0, "cursed");
    const b = dropBases(40, 10).find((x) => Math.abs(x.phase - 0.5) > 0.15)!;
    const along = (slant: number) => {
      const p = dropPose(b, 0, 10, 17, slant, wind, { x: 0, y: 0, z: 0 });
      return { y: p.y, drift: (p.x - b.x) * wind.dirX + (p.z - b.z) * wind.dirZ };
    };
    const calm = along(rainSlant(WIND_MIN));
    const gale = along(rainSlant(1));
    expect(gale.y).toBeCloseTo(calm.y, 9);
    expect(Math.abs(gale.drift)).toBeGreaterThan(Math.abs(calm.drift));
    expect(Math.sign(gale.drift)).toBe(Math.sign(calm.drift)); // the same side: downwind of where it started, centred on the fall
  });
  it("drops fall from the top to the ground and restart, deterministically", () => {
    const wind = windAt(0, 0, 0, "cursed");
    const bases = dropBases(50, 20);
    expect(dropBases(50, 20)).toEqual(bases);
    for (const b of bases) for (let t = 0; t < 6; t += 0.37) {
      const p = dropPose(b, t, 10, 17, 0.4, wind, { x: 0, y: 0, z: 0 });
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(10);
    }
  });
  it("shows more drops and rings as the rain gets heavier, none when it stops", () => {
    expect(activeDrops(0, 400)).toBe(0);
    expect(activeDrops(0.2, 400)).toBeLessThan(activeDrops(1, 400));
    expect(activeDrops(1, 400)).toBe(400);
    expect(activeSplashes(0, 70)).toBe(0);
    expect(activeSplashes(0.3, 70)).toBeLessThan(activeSplashes(1, 70));
    expect(activeSplashes(1, 0)).toBe(0);
  });
  it("splash rings expand and fade within one cycle", () => {
    const j = Array.from({ length: 50 }, (_, i) => i).find((i) => hash01(i, 11) < 0.4)!; // a slot early in its cycle
    const a = splashPose(j, 0, 10, { x: 0, z: 0, radius: 0, fade: 0 });
    const b = splashPose(j, SPLASH_PERIOD_S * 0.5, 10, { x: 0, z: 0, radius: 0, fade: 0 });
    expect(b.radius).toBeGreaterThan(a.radius);
    expect(b.fade).toBeLessThan(a.fade);
    expect(Math.hypot(a.x, a.z)).toBeLessThanOrEqual(10);
  });
  it("wetness is monotonic, 0 when dry and full in a real rain", () => {
    expect(wetness(0)).toBe(0);
    expect(wetness(0.5)).toBe(1);
    expect(wetness(RAIN_FLOOR)).toBe(1); // the wet look is fully on with the base drizzle
    expect(wetness(0.1)).toBeLessThan(wetness(0.2));
    expect(WET_PATH_ROUGHNESS).toBeLessThan(1);
  });
  it("the cursed cloud lanes open up with the dawn and are untouched at dawn 0", () => {
    expect(cloudParting(0)).toEqual({ spread: 1, shrink: 1 });
    expect(cloudParting(1).spread).toBeGreaterThan(2);
    expect(cloudParting(1).shrink).toBeLessThan(0.7);
    expect(cloudParting(0.5).spread).toBeGreaterThan(cloudParting(0.2).spread);
  });
});

// ---- 2. Darker night -------------------------------------------------------------------------
describe("darker night", () => {
  it("has the new pinned values, darker than the old ones, yet still readable", () => {
    // Task 23.18: sun 2.0 -> 1.7 and hemisphere 0.64 -> 0.544 (x0.85 on purpose); colours and exposure unchanged.
    expect(NIGHT).toEqual({ bg: "#050e10", fog: "#050e10", sun: "#b8d8d2", sunIntensity: 1.7, sunPos: [-18, 26, -14], hemiSky: "#2b4a50", hemiGround: "#050b0a", hemiIntensity: 0.544, exposure: 0.88 });
    expect(linearLuma(NIGHT.bg)).toBeLessThan(linearLuma("#0a1717"));
    expect(NIGHT.exposure).toBeLessThan(0.92);
    expect(NIGHT.hemiIntensity).toBeLessThan(0.72);
    // Houses and faces stay lit: keep the moon, hemisphere and exposure above a floor.
    expect(NIGHT.sunIntensity).toBeGreaterThanOrEqual(1.5);
    expect(NIGHT.hemiIntensity).toBeGreaterThanOrEqual(0.5);
    expect(NIGHT.exposure).toBeGreaterThanOrEqual(0.8);
    expect(NIGHT.bg).toBe(NIGHT.fog);
  });
  it("deepens the clouds and the dawn starts exactly from these night values", () => {
    expect(CLOUD_NIGHT_COLOR).toBe("#2e3a4c");
    expect(CLOUD_NIGHT_COLOR).toBe(CLOUD_LOOK.dark.color);
    expect(CLOUD_NIGHT_OPACITY).toBe(0.58);
    expect(CLOUD_NIGHT_OPACITY).toBe(CLOUD_LOOK.dark.opacity);
    expect(dawnLook(NIGHT, 0)).toEqual(NIGHT);
    expect(dawnSky(NIGHT.bg, 0)).toEqual({ top: NIGHT.bg, bottom: NIGHT.bg });
  });
  it("puts the ground fog at the island edge: density never falls toward the rim and the edge puffs are the thick ones", () => {
    let prev = 0;
    for (let r = 0; r <= 1.2; r += 0.05) {
      const d = edgeFogDensity(r);
      expect(d).toBeGreaterThanOrEqual(prev);
      prev = d;
    }
    expect(edgeFogDensity(1)).toBeGreaterThan(edgeFogDensity(0.3) * 3);
    const puffs = fogPuffs(FOG_PUFFS.high, 20);
    expect(puffs).toHaveLength(FOG_PUFFS.high);
    const inner = puffs.filter((p) => p.r01 < 0.5);
    const edge = puffs.filter((p) => p.r01 > 0.85);
    expect(edge.length).toBeGreaterThan(inner.length);
    expect(FOG_PUFFS.low).toBeLessThan(FOG_PUFFS.high);
  });
  it("drifts the fog downwind and keeps it moving without jumps", () => {
    const wind = windAt(5000, 0, 0, "cursed");
    const p = fogPuffs(10, 20)[0]!;
    const pose = { x: 0, z: 0, scale: 1 };
    let last = fogPose(p, 0, wind, pose).x;
    for (let t = 0.1; t < 5; t += 0.1) {
      const x = fogPose(p, t, wind, pose).x;
      if (Math.abs(x - last) > 0.5) break; // the wrap: the puff has faded out by then
      last = x;
    }
    expect(fogPose(p, 0, wind, pose).scale).toBeGreaterThan(0.3);
    expect(fogPose(p, 3, { ...wind, strength: 1 }, pose).x).not.toBe(fogPose(p, 3, { ...wind, strength: 0.6 }, pose).x);
  });
});

// ---- 3. Lightning that means something ----------------------------------------------------------
describe("random strike schedule", () => {
  const times = (rain: number, untilMs: number): number[] => {
    const d = new StormDirector(STORM_SEED);
    const out: number[] = [];
    for (let t = 0; t <= untilMs; t += 50) {
      const s = d.tick(t, rain, 18);
      if (s) out.push(s.flashAt[0]!);
    }
    return out;
  };
  it("is 15-30 s apart at no rain and the first strike is the existing 3-5 s one, deterministically", () => {
    const a = times(0, 10 * 60_000);
    expect(a[0]).toBe(strikeTimeMs(STORM_SEED, 0));
    for (let i = 1; i < a.length; i++) {
      expect(a[i]! - a[i - 1]!).toBeGreaterThanOrEqual(15000);
      expect(a[i]! - a[i - 1]!).toBeLessThanOrEqual(30000);
    }
    expect(times(0, 10 * 60_000)).toEqual(a);
    expect(strikeGapRange(0)).toEqual([15000, 30000]);
    for (let i = 1; i < 30; i++) expect(nextRandomStrikeMs(STORM_SEED, i, 1000, 0)).toBe(strikeTimeMs(STORM_SEED, i) - strikeTimeMs(STORM_SEED, i - 1) + 1000);
  });
  it("comes sooner in heavy rain, never below the hard floor", () => {
    const heavy = times(1, 10 * 60_000);
    const light = times(0, 10 * 60_000);
    expect(heavy.length).toBeGreaterThan(light.length);
    for (let i = 1; i < heavy.length; i++) {
      expect(heavy[i]! - heavy[i - 1]!).toBeGreaterThanOrEqual(STRIKE_FLOOR_MS);
      expect(heavy[i]! - heavy[i - 1]!).toBeLessThanOrEqual(15000);
    }
    fc.assert(
      fc.property(fc.double({ min: -1, max: 2, noNaN: true }), fc.double({ min: -1, max: 2, noNaN: true }), (a, b) => {
        const [aLo, aHi] = strikeGapRange(Math.min(a, b));
        const [bLo, bHi] = strikeGapRange(Math.max(a, b));
        expect(aLo).toBeGreaterThanOrEqual(STRIKE_FLOOR_MS);
        expect(bLo).toBeLessThanOrEqual(aLo);
        expect(bHi).toBeLessThanOrEqual(aHi);
        expect(bHi).toBeGreaterThanOrEqual(bLo);
      }),
      { numRuns: 100 },
    );
  });
});

describe("flash-rate cap", () => {
  const worst = (starts: number[]): number => {
    const s = [...starts].sort((a, b) => a - b);
    let best = 0;
    for (let i = 0, j = 0; i < s.length; i++) {
      while (s[i]! - s[j]! >= FLASH_WINDOW_MS) j++;
      best = Math.max(best, i - j + 1);
    }
    return best;
  };
  it("limitFlashes never lets more than 3 starts into any 1 s window, and keeps order", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 8000 }), { maxLength: 60 }), fc.array(fc.integer({ min: 0, max: 3000 }), { maxLength: 3 }), (req, recent) => {
        const prior = limitFlashes(recent, []);
        const out = limitFlashes(req, prior);
        expect(worst([...prior, ...out])).toBeLessThanOrEqual(FLASH_CAP);
        for (let i = 1; i < out.length; i++) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]!);
        const sorted = [...req].sort((a, b) => a - b);
        out.forEach((t, i) => expect(t).toBeGreaterThanOrEqual(sorted[Math.min(i, sorted.length - 1)]!)); // delayed, never early
      }),
      { numRuns: 200 },
    );
  });
  it("drops a request that would have to wait longer than allowed", () => {
    expect(limitFlashes([0, 10, 20, 30], [], 500)).toEqual([0, 10, 20]);
    expect(limitFlashes([0, 10, 20, 30], [], Infinity)).toEqual([0, 10, 20, 1000]);
    expect(placeStrike(0, [0, 10, 20], 500)).toEqual([]);
    expect(placeStrike(0, [], 500)).toEqual([0, 240]);
  });
  it("holds across random strikes, sickness strikes and both flashes of each strike", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ at: fc.integer({ min: 0, max: 120_000 }), sick: fc.boolean(), burst: fc.integer({ min: 1, max: 5 }) }), { maxLength: 80 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (events, rain) => {
          const d = new StormDirector(STORM_SEED);
          const strikes: Strike[] = [];
          const sorted = [...events].sort((a, b) => a.at - b.at);
          let clock = 0;
          for (const e of sorted) {
            // Walk the clock forward in 100 ms steps so random strikes come due in between.
            for (; clock < e.at; clock += 100) {
              const r = d.tick(clock, rain, 18);
              if (r) strikes.push(r);
            }
            if (e.sick) for (let k = 0; k < e.burst; k++) {
              const s = d.requestSick(e.at, `src/a${k}.ts`, k, -k);
              if (s) strikes.push(s);
            }
          }
          const flashes = strikes.flatMap((s) => s.flashAt);
          expect(worst(flashes)).toBeLessThanOrEqual(FLASH_CAP);
          for (const s of strikes) {
            expect(s.flashAt.length).toBeGreaterThanOrEqual(1);
            expect(s.flashAt.length).toBeLessThanOrEqual(2);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("a house that falls sick", () => {
  const view = (files: number, ...sick: number[]) => cursedWith(files, ...sick);
  it("is detected between two cursed views only: never on load, Preview, or the JINX swap", () => {
    const before = view(12, 2);
    const after = view(12, 2, 5, 7);
    const paths = (v: VillageViewModel, ...i: number[]) => i.map((n) => v.citizens[n]!.path);
    expect(detectNewlySick(before, after)).toEqual(paths(after, 5, 7));
    expect(detectNewlySick(null, after)).toEqual([]); // initial load
    const cozy = cozyView(ws(12, set(5, 7)));
    expect(detectNewlySick(cozy, after)).toEqual([]); // JINX swap or Preview to cursed
    expect(detectNewlySick(after, cozy)).toEqual([]);
    expect(detectNewlySick(cozy, cozy)).toEqual([]);
    expect(detectNewlySick(after, after)).toEqual([]);
    expect(detectNewlySick(after, before)).toEqual([]); // a heal is not a strike
    // A brand new file is not a transition.
    const grown = { ...before, citizens: [...before.citizens, { ...before.citizens[0]!, path: "src/new.ts", face: "sick" as const, expression: "sick" as const }] };
    expect(detectNewlySick(before, grown)).toEqual([]);
    expect(MAX_SICK_STRIKES_PER_UPDATE).toBeGreaterThan(0);
  });
  it("strikes within a small distance of that house, within 1 s, and flashes that house's window only", () => {
    const d = new StormDirector(STORM_SEED);
    const now = 20_000;
    const s = d.requestSick(now, "src/f1/file5.ts", 6, -3)!;
    expect(s.kind).toBe("sick");
    expect(s.path).toBe("src/f1/file5.ts");
    expect(Math.hypot(s.x - 6, s.z + 3)).toBeLessThanOrEqual(SICK_STRIKE_MAX_OFFSET);
    expect(Math.hypot(s.x - 6, s.z + 3)).toBeGreaterThan(0.2);
    expect(s.flashAt[0]! - now).toBeLessThanOrEqual(1000);
    const out = newStormFrame();
    d.sample(s.flashAt[0]! + 30, false, out);
    expect(out.nWindows).toBe(1);
    expect(out.windows[0]).toMatchObject({ path: "src/f1/file5.ts" });
    expect(out.windows[0]!.level).toBe(1);
    expect(out.nBolts).toBe(1);
    expect(out.bolts[0]).toMatchObject({ near: true, x: s.x, z: s.z });
    expect(out.flash).toBe(FLASH_MAX);
    expect(out.eye).toBeGreaterThan(0.5);
    d.sample(s.flashAt[0]! + 2000, false, out);
    expect(out.nWindows).toBe(0);
    expect(out.flash).toBe(0);
    d.sample(s.flashAt[0]! - 50, false, out); // before the flash: nothing yet
    expect(out.nWindows).toBe(0);
    expect(sickStrikePoint(STORM_SEED, 3, 1, 1)).toEqual(sickStrikePoint(STORM_SEED, 3, 1, 1));
  });
  it("lights the scene from the bolt's side with a cold flash and flares the castle eyes for about 300 ms", () => {
    const d = new StormDirector(STORM_SEED);
    const s = d.requestSick(1000, "a.ts", 0, -8)!; // north of the centre
    const out = newStormFrame();
    d.sample(s.flashAt[0]! + 10, false, out);
    expect(out.flash).toBe(FLASH_MAX);
    expect(out.dirZ).toBeLessThan(-0.9);
    expect(Math.hypot(out.dirX, out.dirZ)).toBeCloseTo(1, 6);
    expect(eyeFlareAt(0, false)).toBe(0);
    expect(eyeFlareAt(40, false)).toBe(1);
    expect(eyeFlareAt(299, false)).toBeLessThan(0.05);
    expect(eyeFlareAt(300, false)).toBe(0);
    expect(windowFlashAt(100, false)).toBe(1);
    expect(windowFlashAt(500, false)).toBe(0);
  });
});

describe("thunder", () => {
  it("is late by 0.4 s near and about 3 s far, growing with distance; loudness falls", () => {
    expect(thunderDelayMs(0)).toBe(400);
    expect(thunderDelayMs(THUNDER_FAR_DIST)).toBe(3000);
    expect(thunderDelayMs(1e6)).toBe(3000);
    expect(thunderLoudness(0)).toBe(1);
    expect(thunderLoudness(1e6)).toBeLessThan(0.3);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 200, noNaN: true }), fc.double({ min: 0, max: 200, noNaN: true }), (a, b) => {
        const [near, far] = a < b ? [a, b] : [b, a];
        expect(thunderDelayMs(far)).toBeGreaterThanOrEqual(thunderDelayMs(near));
        expect(thunderLoudness(far)).toBeLessThanOrEqual(thunderLoudness(near));
      }),
      { numRuns: 100 },
    );
  });
  it("is a deeper roll than before, with two later sub-rumbles", () => {
    const t = deepThunder(STORM_SEED, 4, 1);
    expect(t.cutoffHz).toBeLessThan(220);
    expect(t.decaySec).toBeGreaterThan(3.5);
    expect(t.rumbles).toHaveLength(2);
    expect(t.rumbles[0]!.afterSec).toBeLessThan(t.rumbles[1]!.afterSec);
    expect(deepThunder(STORM_SEED, 4, 0.3).gain).toBeLessThan(t.gain);
  });
});

// ---- 4. Reduced motion, tiers, Cozy ----------------------------------------------------------
describe("reduced motion", () => {
  it("has no rain or splash particles at any tier", () => {
    for (const tier of QUALITY_TIERS) {
      const b = particleBudget(tier, true);
      expect(b.rain).toBe(0);
      expect(b.splashes).toBe(0);
      expect(budgetTotal(b)).toBe(0);
    }
  });
  it("shows lightning as a soft glow: no bolt, rises and falls over at least 300 ms, never a strobe", () => {
    expect(SOFT_RISE_MS).toBeGreaterThanOrEqual(300);
    expect(SOFT_FALL_MS).toBeGreaterThanOrEqual(300);
    expect(SOFT_PEAK).toBeLessThan(FLASH_MAX / 2);
    const d = new StormDirector(STORM_SEED);
    const s = d.requestSick(0, "a.ts", 1, 1)!;
    const out = newStormFrame();
    let prev = 0;
    let peak = 0;
    let rising = true;
    let direction = 0;
    for (let t = s.flashAt[0]! - 100; t < s.flashAt[0]! + 1500; t += 16) {
      d.sample(t, true, out);
      expect(out.nBolts).toBe(0);
      expect(out.flash).toBeLessThanOrEqual(SOFT_PEAK + 1e-9);
      expect(Math.abs(out.flash - prev)).toBeLessThan(SOFT_PEAK * 0.1); // no jump between frames
      if (out.flash < prev - 1e-9) rising = false;
      if (out.flash > prev + 1e-9 && !rising) direction++; // never rises again after falling: one soft swell
      peak = Math.max(peak, out.flash);
      prev = out.flash;
    }
    expect(direction).toBe(0);
    expect(peak).toBeCloseTo(SOFT_PEAK, 2);
    expect(softGlowAt(SOFT_RISE_MS / 2)).toBeLessThan(0.6);
    expect(eyeFlareAt(150, true)).toBeLessThan(1); // the eye flare is a soft glow too
    expect(softGlowAt(0)).toBe(0);
    expect(softGlowAt(SOFT_RISE_MS + SOFT_FALL_MS)).toBe(0);
  });
});

describe("quality tiers", () => {
  it("gives low about a third of the raindrops and no splashes; medium about 60%; off a handful; high all", () => {
    const high = particleBudget("high", false);
    expect(high).toEqual(HIGH_BUDGET);
    expect(particleBudget("low", false).rain / high.rain).toBeCloseTo(1 / 3, 1);
    expect(particleBudget("low", false).splashes).toBe(0);
    expect(particleBudget("medium", false).rain / high.rain).toBeCloseTo(0.6, 1);
    expect(particleBudget("medium", false).splashes).toBeGreaterThan(0);
    expect(particleBudget("off", false).rain).toBeGreaterThan(0);
    expect(particleBudget("off", false).rain).toBeLessThan(particleBudget("low", false).rain);
    expect(particleBudget("off", false).splashes).toBe(0);
  });
  it("keeps every total under its cap (the rain has its own cap; the ambient cap is unchanged)", () => {
    for (const tier of QUALITY_TIERS) {
      const b = particleBudget(tier, false);
      expect(budgetTotal(b)).toBeLessThan(PARTICLE_CAP);
      expect(rainTotal(b)).toBeLessThanOrEqual(RAIN_CAP);
    }
    expect(PARTICLE_CAP).toBe(600);
  });
});

describe("Cozy view stays untouched", () => {
  it("never carries rain, storm or sick faces, whatever the real world holds", () => {
    const world = ws(30, set(0, 1, 2, 3, 4, 5, 6, 7));
    const cozy = cozyView(world);
    expect(cozy.ambience).toBe("day");
    expect(cozy.clouds).toBe("white");
    expect(cozy.citizens.every((c) => c.face === "happy" && c.expression === "happy")).toBe(true);
    expect(sickCountOf(cozy)).toBe(0);
    expect(rainTarget(cozy)).toBe(0);
    expect(stormActive(cozy)).toBe(false);
    expect(detectNewlySick(cozy, cozyView(ws(30, set(0, 1, 2, 3, 4, 5, 6, 7, 8, 9))))).toEqual([]);
    expect(rainTarget(cursedView(world))).toBeGreaterThan(0.5); // the cursed view of the same world does rain
    expect(DAY).toMatchObject({ bg: "#b4d8e3", fog: "#b4d8e3", exposure: 1.05 });
  });
});

// ---- 5. Sound ---------------------------------------------------------------------------------
class FakeParam {
  value = 0;
  events: [string, number, number][] = [];
  cancelScheduledValues(t: number) { this.events.push(["cancel", 0, t]); }
  setValueAtTime(v: number, t: number) { this.events.push(["set", v, t]); this.value = v; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(["linear", v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push(["exp", v, t]); }
  /** The last value ramped to. */
  get target(): number { return [...this.events].reverse().find((e) => e[0] === "linear")?.[1] ?? this.value; }
}
class FakeNode {
  disconnects = 0;
  constructor(readonly kind: string, readonly ctx: FakeContext) { ctx.nodes.push(this); }
  connect<T>(n: T): T { return n; }
  disconnect() { this.disconnects++; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeFilter extends FakeNode { type = ""; frequency = new FakeParam(); Q = new FakeParam(); }
class FakeSource extends FakeNode {
  buffer: unknown = null; loop = false; playbackRate = new FakeParam(); frequency = new FakeParam();
  startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t = 0) { this.startAt = t; }
  stop(t = 0) { this.stopAt = t; }
}
class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 50;
  state: "running" | "suspended" | "closed" = "suspended";
  destination = {} as unknown;
  createGain() { return new FakeGain("gain", this); }
  createBiquadFilter() { return new FakeFilter("filter", this); }
  createBufferSource() { return new FakeSource("source", this); }
  createOscillator() { return new FakeSource("osc", this); }
  createBuffer(_c: number, length: number) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  resume() { this.state = "running"; return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
  close() { this.state = "closed"; return Promise.resolve(); }
}
/** The loop sources that are not the wind (rain is the loop playing the recorded rain buffer). */
const loops = (ctx: FakeContext) => ctx.nodes.filter((n): n is FakeSource => n.kind === "source" && (n as FakeSource).loop);
const RAIN_BUF = { duration: 24 } as unknown as AudioBuffer;
/** The rain loop sources (the loop playing the recorded rain buffer). */
const rainLoops = (ctx: FakeContext) => loops(ctx).filter((s) => s.buffer === RAIN_BUF);

describe("storm audio: rain, wind and deep thunder", () => {
  let ctx: FakeContext;
  let factory: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
    factory = vi.fn(() => ctx as unknown as AudioContext);
  });
  afterEach(() => vi.useRealTimers());

  it("targets rise with the rain and the wind, and the rain is silent at 0", () => {
    expect(rainTargets(0).gain).toBe(0);
    expect(rainTargets(0.2).gain).toBeLessThan(rainTargets(0.9).gain);
    expect(windTargets(0.2, 1).gain).toBeLessThan(windTargets(0.9, 1).gain);
    expect(windTargets(0.9, 0.6).gain).toBeLessThan(windTargets(0.9, 1).gain);
    expect(windTargets(0.9, 1).filterHz).toBeGreaterThan(windTargets(0, 1).filterHz);
  });

  it("creates nothing before the toggle, even with rain and storm set", () => {
    const audio = createStormAudio(factory);
    audio.setRecorded("rain", RAIN_BUF);
    audio.setWindActive(true);
    audio.setStormIntensity(1, 1);
    audio.thunder(STORM_SEED, 1, 1, 1);
    expect(factory).not.toHaveBeenCalled();
    expect(ctx.nodes).toHaveLength(0);
    audio.setEnabled(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(rainLoops(ctx)).toHaveLength(1); // the rain that was waiting starts with the gesture
  });

  it("makes a rain hiss that follows the strength and stops when the rain stops", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.setRecorded("rain", RAIN_BUF);
    audio.setWindActive(true);
    expect(rainLoops(ctx)).toHaveLength(0); // no rain yet
    audio.setStormIntensity(0.3, 0.8);
    const [rain] = loops(ctx).filter((s) => s.loop).slice(1); // first loop is the wind
    expect(rainLoops(ctx)).toHaveLength(1);
    const gain = ctx.nodes.filter((n): n is FakeGain => n.kind === "gain").at(-1)!;
    const light = gain.gain.target;
    expect(light).toBeCloseTo(rainTargets(0.3).gain, 6);
    audio.setStormIntensity(0.9, 0.8);
    expect(gain.gain.target).toBeCloseTo(rainTargets(0.9).gain, 6);
    expect(gain.gain.target).toBeGreaterThan(light);
    audio.setStormIntensity(0, 0.8);
    expect(gain.gain.target).toBe(0);
    expect(rain!.stopAt).not.toBeNull();
    rain!.onended!();
    expect(rain!.disconnects).toBe(1);
  });

  it("ignores tiny changes, raises the wind with the rain and stops rain with the storm and the toggle", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.setRecorded("rain", RAIN_BUF);
    audio.setWindActive(true);
    audio.setStormIntensity(0.2, 0.8);
    const wind = loops(ctx)[0]!;
    const events = () => ctx.nodes.reduce((n, x) => n + ((x as FakeGain).gain?.events.length ?? 0), 0);
    const before = events();
    audio.setStormIntensity(0.205, 0.805);
    expect(events()).toBe(before);
    audio.setStormIntensity(0.9, 1);
    expect(events()).toBeGreaterThan(before);
    audio.setWindActive(false); // cozy or finished: the rain stops too
    const rain = loops(ctx).find((s) => s !== wind && s.stopAt !== null);
    expect(rain).toBeDefined();
    audio.setWindActive(true);
    audio.setStormIntensity(0.9, 1);
    audio.setEnabled(false);
    expect(loops(ctx).filter((s) => s.stopAt === null)).toHaveLength(0);
  });

  it("schedules deeper thunder later and quieter for farther strikes, with sub-rumbles, and cleans up", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.thunder(STORM_SEED, 3, thunderDelayMs(5) / 1000, thunderLoudness(5));
    audio.thunder(STORM_SEED, 3, thunderDelayMs(45) / 1000, thunderLoudness(45));
    const sources = ctx.nodes.filter((n): n is FakeSource => n.kind === "source");
    expect(sources).toHaveLength(6); // main roll + two sub-rumbles, twice
    const near = sources[0]!;
    const far = sources[3]!;
    expect(far.startAt! - near.startAt!).toBeCloseTo((thunderDelayMs(45) - thunderDelayMs(5)) / 1000, 6);
    const filters = ctx.nodes.filter((n): n is FakeFilter => n.kind === "filter");
    expect(filters[0]!.frequency.value).toBeLessThan(220);
    expect(filters[1]!.frequency.value).toBeLessThan(filters[0]!.frequency.value);
    expect(far.stopAt! - far.startAt!).toBeGreaterThan(3.5);
    const gains = ctx.nodes.filter((n): n is FakeGain => n.kind === "gain");
    const peak = (g: FakeGain) => g.gain.events.find((e) => e[0] === "linear")![1];
    expect(peak(gains[5]!)).toBeLessThan(peak(gains[2]!)); // far main roll vs near main roll (gains[0] is the master, gains[1] the bed)
    sources.forEach((s) => s.onended!());
    expect(sources.every((s) => s.disconnects === 1)).toBe(true);
  });

  it("never throws without Web Audio", () => {
    const audio = createStormAudio(() => null);
    expect(() => {
      audio.setEnabled(true);
      audio.setWindActive(true);
      audio.setStormIntensity(1, 1);
      audio.thunder(STORM_SEED, 0, 1, 0.5);
      audio.dispose();
    }).not.toThrow();
  });
});
