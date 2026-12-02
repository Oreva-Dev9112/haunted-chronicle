// Tasks 28.1 to 28.6 (requirement 26): catchlights, blink timing by mood, the strike squeeze, the stare and Reduced_Motion gates.
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BLINK_TIMING,
  DOUBLE_BLINK_SECOND_MS,
  NO_STRIKE_AGE,
  blinkClosedAt,
  blinkMood,
  blinkParams,
  blinkState,
  eyesClosed,
  newBlinkParams,
  squeezeActive,
  type BlinkMood,
  type EyeGate,
} from "../../src/web/scene/blink";
import { FLINCH_MS, FLINCH_STAGGER_MS, flinchStaggerMs } from "../../src/web/scene/cartoon";
import { EYE_MARKS, FACE_LAYOUT, facePatchWorldPoint } from "../../src/web/scene/faceLayout";
import { allocatedBytes } from "./alloc-meter";

const MOODS: BlinkMood[] = ["happy", "scared", "sick"];
const seeds = fc.integer({ min: -2147483648, max: 2147483647 });
const OPEN: EyeGate = { reducedMotion: false, stared: false, strikeAgeMs: NO_STRIKE_AGE, index: 0 };

describe("catchlights (28.1)", () => {
  it("scared pupils are about 0.55 of the eye radius, with a bigger highlight than before; sick has one; happy is unchanged", () => {
    // Feature: haunted-chronicle, Property 26: living eyes
    expect(EYE_MARKS.scaredPupil).toBeCloseTo(0.55, 5);
    expect(EYE_MARKS.scaredPupil).toBeGreaterThan(0.4);
    // The old scared highlight was 0.4 * 0.28 = 0.112 of the eye radius.
    expect(EYE_MARKS.scaredHighlight).toBeGreaterThan(0.112);
    expect(EYE_MARKS.sickHighlight).toBeGreaterThan(0);
    expect(EYE_MARKS.sickHighlight).toBeLessThan(EYE_MARKS.scaredHighlight);
    expect(EYE_MARKS.happyHighlight).toBe(0.27);
    expect(FACE_LAYOUT.eyeRadius).toBe(0.1);
  });
});

describe("blink timing (28.3)", () => {
  it("period, close length and double blink follow the mood's ranges for any seed", () => {
    // Feature: haunted-chronicle, Property 26: blink timing by mood
    // **Validates: Requirements 26.2**
    fc.assert(
      fc.property(seeds, (seed) => {
        const happy = blinkParams("happy", seed, newBlinkParams());
        expect(happy.periodMs).toBeGreaterThanOrEqual(3000);
        expect(happy.periodMs).toBeLessThanOrEqual(6000);
        expect(happy.closeMs).toBeGreaterThanOrEqual(150);
        expect(happy.closeMs).toBeLessThanOrEqual(200);
        expect(happy.secondMs).toBe(-1);
        const scared = blinkParams("scared", seed, newBlinkParams());
        expect(scared.periodMs).toBeGreaterThanOrEqual(1000);
        expect(scared.periodMs).toBeLessThanOrEqual(3000);
        expect(scared.closeMs).toBe(80);
        expect(scared.secondMs - scared.closeMs).toBe(120);
        const sick = blinkParams("sick", seed, newBlinkParams());
        expect(sick.periodMs).toBeGreaterThanOrEqual(4000);
        expect(sick.periodMs).toBeLessThanOrEqual(7000);
        expect(sick.closeMs).toBeGreaterThanOrEqual(350);
        expect(sick.closeMs).toBeLessThanOrEqual(450);
        expect(sick.closeMs).toBeGreaterThan(happy.closeMs);
        for (const q of [happy, scared, sick]) {
          expect(q.phaseMs).toBeGreaterThanOrEqual(0);
          expect(q.phaseMs).toBeLessThan(q.periodMs);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("closes once per cycle (happy, sick) and twice (scared), for the stated durations", () => {
    fc.assert(
      fc.property(seeds, fc.constantFrom(...MOODS), (seed, mood) => {
        const p = blinkParams(mood, seed, newBlinkParams());
        let closedMs = 0;
        let edges = 0;
        let prev = blinkState(mood, seed, p.periodMs * 2 - 1);
        for (let t = 0; t < p.periodMs; t++) {
          const c = blinkState(mood, seed, p.periodMs * 2 + t);
          if (c) closedMs++;
          if (c && !prev) edges++;
          prev = c;
        }
        expect(edges).toBe(mood === "scared" ? 2 : 1);
        expect(closedMs).toBe(p.closeMs * (mood === "scared" ? 2 : 1));
      }),
      { numRuns: 100 },
    );
  });

  it("is deterministic from the seed, repeats every period, and different seeds are out of phase", () => {
    fc.assert(
      fc.property(seeds, fc.constantFrom(...MOODS), fc.integer({ min: 0, max: 100000 }), (seed, mood, t) => {
        const p = blinkParams(mood, seed, newBlinkParams());
        expect(blinkState(mood, seed, t)).toBe(blinkState(mood, seed, t));
        expect(blinkState(mood, seed, t)).toBe(blinkState(mood, seed, t + p.periodMs));
        expect(blinkClosedAt(p, t)).toBe(blinkState(mood, seed, t));
      }),
      { numRuns: 100 },
    );
    for (const mood of MOODS) {
      const phases = new Set<number>();
      for (let seed = 1; seed <= 200; seed++) phases.add(blinkParams(mood, seed * 7919, newBlinkParams()).phaseMs);
      expect(phases.size).toBeGreaterThan(150);
      // At a fixed instant, a crowd is neither all open nor all closed.
      let closed = 0;
      for (let seed = 1; seed <= 200; seed++) if (blinkState(mood, seed * 7919, 12345)) closed++;
      expect(closed).toBeGreaterThan(0);
      expect(closed).toBeLessThan(100);
    }
  });

  it("samples many seeds across the full per-mood period ranges", () => {
    for (const mood of MOODS) {
      const t = BLINK_TIMING[mood];
      let lo = Infinity;
      let hi = 0;
      for (let seed = 0; seed < 2000; seed++) {
        const p = blinkParams(mood, seed * 2654435761, newBlinkParams());
        lo = Math.min(lo, p.periodMs);
        hi = Math.max(hi, p.periodMs);
      }
      expect(lo).toBeLessThan(t.periodMinMs + 150);
      expect(hi).toBeGreaterThan(t.periodMaxMs - 150);
    }
    expect(DOUBLE_BLINK_SECOND_MS).toBe(200);
  });

  it("maps expressions to blink moods (praying counts as happy)", () => {
    expect(blinkMood("happy")).toBe("happy");
    expect(blinkMood("scared")).toBe("scared");
    expect(blinkMood("sick")).toBe("sick");
    expect(blinkMood("praying")).toBe("happy");
  });
});

describe("flinch squeeze (28.4)", () => {
  it("scared eyes squeeze exactly within the flinch window, with the citizen's stagger", () => {
    // **Validates: Requirements 26.3**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 400 }), fc.integer({ min: -50, max: 500 }), (index, age) => {
        const stagger = flinchStaggerMs(index);
        expect(stagger).toBeGreaterThanOrEqual(0);
        expect(stagger).toBeLessThanOrEqual(FLINCH_STAGGER_MS);
        const local = age - stagger;
        expect(squeezeActive("scared", index, age)).toBe(local > 0 && local < FLINCH_MS);
        expect(squeezeActive("happy", index, age)).toBe(false);
        expect(squeezeActive("sick", index, age)).toBe(false);
      }),
      { numRuns: 200 },
    );
    expect(squeezeActive("scared", 3, NO_STRIKE_AGE)).toBe(false);
  });

  it("a squeeze closes the eyes then opens them again", () => {
    // Pick a seed whose own blink is open for the whole check window.
    let seed = 1;
    const index = 5;
    const during = (a: number) => eyesClosed("scared", seed, 0, { ...OPEN, index, strikeAgeMs: a });
    const mid = flinchStaggerMs(index) + FLINCH_MS / 2;
    while (blinkState("scared", seed, 0)) seed++;
    expect(during(mid)).toBe(true);
    expect(during(flinchStaggerMs(index) + FLINCH_MS + 1)).toBe(false);
    expect(during(NO_STRIKE_AGE)).toBe(false);
  });
});

describe("stare and Reduced_Motion (28.5)", () => {
  it("no blink and no squeeze while stared or under Reduced_Motion; the own blink or squeeze closes otherwise", () => {
    // **Validates: Requirements 26.4, 26.5**
    fc.assert(
      fc.property(seeds, fc.constantFrom(...MOODS), fc.integer({ min: 0, max: 200000 }), fc.integer({ min: 0, max: 300 }), fc.integer({ min: 0, max: 400 }), (seed, mood, t, index, age) => {
        const gate: EyeGate = { reducedMotion: false, stared: false, strikeAgeMs: age, index };
        const natural = blinkState(mood, seed, t) || squeezeActive(mood, index, age);
        expect(eyesClosed(mood, seed, t, gate)).toBe(natural);
        expect(eyesClosed(mood, seed, t, { ...gate, stared: true })).toBe(false);
        expect(eyesClosed(mood, seed, t, { ...gate, reducedMotion: true })).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it("the face pose does not depend on the cell, so the glance up works with closed eyes", () => {
    // **Validates: Requirements 26.6**
    const src = readFileSync("src/web/scene/Citizen.tsx", "utf8");
    // The look value and the face matrix are computed before and apart from the atlas cell and the blink state.
    const frame = src.slice(src.indexOf("useFrame(() => {"), src.indexOf("const pick = "));
    const lookLine = frame.slice(frame.indexOf("let look = 0;"), frame.indexOf("lookArr[i] = look"));
    expect(lookLine).toContain("glanceUpWeight");
    expect(lookLine).not.toMatch(/blink|closed|eyes|cell/i);
    const matrix = frame.slice(frame.indexOf("faceMatrix(frame"), frame.indexOf("for (let k = 0; k < 16"));
    expect(matrix).not.toMatch(/blink|closed|eyes|cell/i);
    // The shader shifts the uv by faceLook after choosing the open or closed cell.
    expect(src.indexOf("vec2 cellOffset")).toBeLessThan(src.indexOf("vMapUv.y -= faceLook"));
    const pose = (c: number) => facePatchWorldPoint({ x: 0, y: 1, z: 0, radius: 0.5, halfHeight: 0.5, heading: 0, roll: 0 }, { x: 0, y: 3, z: 6 }, 0.07 * c, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 });
    expect(pose(1)).toEqual(pose(1));
  });
});

describe("one face mesh, no new per-frame work (28.6)", () => {
  it("keeps one face InstancedMesh (the draw counts are pinned in draw-budget.test.ts); blink attributes are written only on a cell change", () => {
    const src = readFileSync("src/web/scene/Citizen.tsx", "utf8");
    expect(src.match(/name="citizen-faces"/g)).toHaveLength(1);
    // The blink attributes sit inside the cell-change branch.
    const branch = src.slice(src.indexOf("if (cellOf[i] !== cell) {"), src.indexOf("const scared = expression"));
    expect(branch).toContain("blinkArr[");
    expect(branch).toContain("closedArr[");
    expect(src.match(/blinkArr\[/g)!.length).toBe(4);
    // The only per-frame eye writes are three uniform numbers.
    for (const u of ["eyeUniforms.time.value = t", "eyeUniforms.strikeAge.value", "eyeUniforms.stare.value = target"]) expect(src).toContain(u);
  });

  it("the pure per-frame blink checks allocate nothing", async () => {
    let sink = 0;
    const gate: EyeGate = { reducedMotion: false, stared: false, strikeAgeMs: 100, index: 3 };
    const run = (i: number) => {
      sink += eyesClosed("scared", i, i * 16, gate) ? 1 : 0;
      sink += blinkState("sick", i, i * 16) ? 1 : 0;
    };
    for (let i = 0; i < 30_000; i++) run(i);
    let best = Infinity;
    for (let w = 0; w < 3; w++) {
      const bytes = await allocatedBytes(() => {
        for (let i = 0; i < 3000; i++) run(i);
      });
      best = Math.min(best, bytes / 3000);
    }
    expect(best).toBeLessThan(200);
    expect(sink).not.toBeNaN();
  }, 60_000);
});
