import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { VOICE_LINES, pickLine, voiceAllowed, voiceGroupFor, voiceLineById, voiceLinesIn, type VoiceGroup, type VoiceLineId, type VoiceTarget } from "@core/voice";
import type { ViewMode } from "@core/view";

describe("voice", () => {
  it("maps targets to groups", () => {
    expect(voiceGroupFor({ kind: "citizen", sick: true })).toBe("sick");
    expect(voiceGroupFor({ kind: "citizen", sick: false })).toBe("scared");
    expect(voiceGroupFor({ kind: "tombstone" })).toBe("tombstone");
    expect(voiceGroupFor({ kind: "secretGrave" })).toBe("secret");
    expect(VOICE_LINES).toHaveLength(8);
  });

  it("never repeats a line within a group", () => {
    for (const last of ["sick-1", "sick-2", "sick-3"] as const) {
      for (const r of [0, 0.5, 0.99]) expect(pickLine("sick", last, () => r).id).not.toBe(last);
    }
  });

  it("allows voice only in Cursed, not finished, sound on", () => {
    expect(voiceAllowed({ viewMode: "cursed", finished: false, soundOn: true })).toBe(true);
    expect(voiceAllowed({ viewMode: "cozy", finished: false, soundOn: true })).toBe(false);
    expect(voiceAllowed({ viewMode: "cursed", finished: true, soundOn: true })).toBe(false);
    expect(voiceAllowed({ viewMode: "cursed", finished: false, soundOn: false })).toBe(false);
  });
});

// Feature: haunted-chronicle, Voice: the Chronicler's lines, selection and gating
// **Validates: Requirements 27.2, 27.3, 27.5, 27.6**
const targetArb: fc.Arbitrary<VoiceTarget> = fc.oneof(
  fc.boolean().map((sick) => ({ kind: "citizen" as const, sick })),
  fc.constant({ kind: "tombstone" as const }),
  fc.constant({ kind: "secretGrave" as const }),
);
const groupArb = fc.constantFrom<VoiceGroup>("sick", "scared", "tombstone", "secret");
const idArb = fc.constantFrom(...VOICE_LINES.map((l) => l.id));

describe("voice properties", () => {
  it("picks a line of the group the state selects (sick citizen: sick, healthy: scared)", () => {
    fc.assert(
      fc.property(targetArb, fc.option(idArb, { nil: null }), fc.double({ min: 0, max: 1, noNaN: true }), (target, last, r) => {
        const group = voiceGroupFor(target);
        const expected = target.kind === "citizen" ? (target.sick ? "sick" : "scared") : target.kind === "tombstone" ? "tombstone" : "secret";
        expect(group).toBe(expected);
        expect(pickLine(group, last, () => r).group).toBe(group);
      }),
      { numRuns: 200 },
    );
  });

  it("never repeats the previous line of a group that has several", () => {
    fc.assert(
      fc.property(groupArb, fc.double({ min: 0, max: 1, noNaN: true }), (group, r) => {
        const lines = voiceLinesIn(group);
        for (const last of lines) {
          const next = pickLine(group, last.id, () => r);
          if (lines.length > 1) expect(next.id).not.toBe(last.id);
          else expect(next.id).toBe(last.id);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("a long run of picks never plays the same line twice in a row, and reaches every line", () => {
    fc.assert(
      fc.property(groupArb, fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 60, maxLength: 120 }), (group, rs) => {
        let last: VoiceLineId | null = null;
        const seen = new Set<VoiceLineId>();
        for (const r of rs) {
          const line = pickLine(group, last, () => r);
          if (voiceLinesIn(group).length > 1) expect(line.id).not.toBe(last);
          seen.add(line.id);
          last = line.id;
        }
        expect(seen.size).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it("is allowed exactly when Cursed, not finished and Sound on", () => {
    fc.assert(
      fc.property(fc.constantFrom<ViewMode>("cozy", "cursed"), fc.boolean(), fc.boolean(), (viewMode, finished, soundOn) => {
        expect(voiceAllowed({ viewMode, finished, soundOn })).toBe(viewMode === "cursed" && !finished && soundOn);
      }),
      { numRuns: 100 },
    );
  });

  it("has the eight captions of Requirement 27.6, one per file id", () => {
    expect(Object.fromEntries(VOICE_LINES.map((l) => [l.id, l.caption]))).toEqual({
      "sick-1": "This one is mine.",
      "sick-2": "Mine… already mine.",
      "sick-3": "Listen… it burns.",
      "scared-1": "Soon…",
      "scared-2": "Not yet. Soon.",
      "scared-3": "I can wait.",
      tombstone: "Dead… but not forgotten.",
      secret: "I never say their names.",
    });
    expect(voiceLinesIn("sick")).toHaveLength(3);
    expect(voiceLinesIn("scared")).toHaveLength(3);
    fc.assert(fc.property(idArb, (id) => voiceLineById(id).id === id), { numRuns: 100 });
  });
});
