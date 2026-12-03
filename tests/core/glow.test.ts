// Chronicle focus glow envelope (task 33.3).
// **Validates: Requirements 29.4, 29.5, 29.6**
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { GLOW_DURATION_MS, GLOW_REDUCED_FADE_MS, glowEnvelope } from "@core/glow";

const RUNS = { numRuns: 200 };

describe("glowEnvelope", () => {
  // Feature: haunted-chronicle, Task 33.3 (req 29, no design property number): the focus glow envelope stays in [0,1], is deterministic and is 0 from 3000 ms on
  it("stays within [0,1], is deterministic, and is 0 at and after 3000 ms and below 0", () => {
    fc.assert(
      fc.property(fc.double({ min: -10_000, max: 20_000, noNaN: true }), fc.boolean(), (t, reduced) => {
        const v = glowEnvelope(t, reduced);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(glowEnvelope(t, reduced)).toBe(v);
        if (t < 0) expect(v).toBe(0);
        if (!reduced && t >= GLOW_DURATION_MS) expect(v).toBe(0);
        if (reduced && t >= GLOW_DURATION_MS + GLOW_REDUCED_FADE_MS) expect(v).toBe(0);
      }),
      RUNS,
    );
  });

  // Feature: haunted-chronicle, Task 33.3 (req 29, no design property number): reduced motion is steady at 1 until 3000 ms, then fades to 0, with no pulses
  it("reduced motion is steady at 1 until 3000 ms, then falls monotonically to 0", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: GLOW_DURATION_MS - 1e-6, noNaN: true }), fc.double({ min: 0, max: GLOW_REDUCED_FADE_MS, noNaN: true }), fc.double({ min: 0, max: GLOW_REDUCED_FADE_MS, noNaN: true }), (t, a, b) => {
        expect(glowEnvelope(t, true)).toBe(1);
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(glowEnvelope(GLOW_DURATION_MS + hi, true)).toBeLessThanOrEqual(glowEnvelope(GLOW_DURATION_MS + lo, true));
      }),
      RUNS,
    );
  });

  it("pulses exactly 3 times in 3 seconds in normal motion", () => {
    const peaks: number[] = [];
    const troughs: number[] = [];
    let prev = glowEnvelope(0, false);
    let rising = true;
    for (let t = 1; t < GLOW_DURATION_MS; t++) {
      const v = glowEnvelope(t, false);
      if (rising && v < prev) {
        peaks.push(t - 1);
        rising = false;
      } else if (!rising && v > prev) {
        troughs.push(t - 1);
        rising = true;
      }
      prev = v;
    }
    expect(peaks).toHaveLength(3);
    // The last descent (the final fade) ends at 0 with no further rise.
    expect(troughs).toHaveLength(2);
    expect(glowEnvelope(GLOW_DURATION_MS, false)).toBe(0);
  });

  it("reduced motion has no pulses: a single steady plateau then one fade", () => {
    let changes = 0;
    let prev = glowEnvelope(0, true);
    let dir = 0;
    for (let t = 1; t < 4000; t++) {
      const v = glowEnvelope(t, true);
      const d = Math.sign(v - prev);
      if (d !== 0 && d !== dir) {
        changes++;
        dir = d;
      }
      prev = v;
    }
    expect(changes).toBe(1);
    expect(dir).toBe(-1);
  });
});
