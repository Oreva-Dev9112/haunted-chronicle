import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ZAP_MIN_GAP_MS, screamOnJinx, zapAllowed } from "../../src/core/voice";

describe("zap throttle (28.3)", () => {
  it("allows the first zap and refuses one under 1500 ms, allows one at 1500 ms", () => {
    expect(ZAP_MIN_GAP_MS).toBe(1500);
    expect(zapAllowed(null, 0)).toBe(true);
    expect(zapAllowed(1000, 2499)).toBe(false);
    expect(zapAllowed(1000, 2500)).toBe(true);
    expect(zapAllowed(1000, 9000)).toBe(true);
  });

  // Feature: haunted-chronicle, Property 28: A zap plays only when none played yet or at least 1500 ms passed since the last one
  it("is allowed exactly when the gap is at least 1500 ms (>= 100 runs)", () => {
    // **Validates: Requirements 28.3**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 10_000 }), (last, gap) => {
        expect(zapAllowed(last, last + gap)).toBe(gap >= 1500);
      }),
      { numRuns: 200 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), (now) => {
        expect(zapAllowed(null, now)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: haunted-chronicle, Property 28: A sequence of zap times plays no two zaps closer than 1500 ms
  it("keeps every played zap at least 1500 ms from the previous one (>= 100 runs)", () => {
    // **Validates: Requirements 28.3**
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 20_000 }), { maxLength: 60 }), (steps) => {
        let now = 0;
        let last: number | null = null;
        const played: number[] = [];
        for (const s of steps) {
          now += s;
          if (zapAllowed(last, now)) {
            played.push(now);
            last = now;
          }
        }
        for (let i = 1; i < played.length; i++) expect(played[i]! - played[i - 1]!).toBeGreaterThanOrEqual(1500);
      }),
      { numRuns: 200 },
    );
  });
});

describe("scream decision (28.4)", () => {
  // Feature: haunted-chronicle, Property 29: The scream plays only on a real JINX with Sound on
  it("is true only when both the JINX is real and Sound is on", () => {
    // **Validates: Requirements 28.4**
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (realJinx, soundOn) => {
        expect(screamOnJinx({ realJinx, soundOn })).toBe(realJinx && soundOn);
      }),
      { numRuns: 100 },
    );
  });
});
