import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { countWords, hasEmoji, MAX_ENTRY_WORDS, reduceChronicle } from "@core/chronicle";
import { deriveWorldState } from "@core/world";
import type { Event, Snapshot, WorldState } from "@core/types";
// Feature: haunted-chronicle, Property 10: Chronicle entry shape
// For all Events (each with an arbitrary `atMs`), the generated Chronicle_Entry's text contains at
// most 30 words and no emoji character, its Evidence_Line names a path in `everSeenPaths`, and its
// `atMs` equals the `atMs` of the first event in its group.
// **Validates: Requirements 14.2, 14.3, 14.4**

// Independent emoji oracle: pictographs, emoji-presentation characters, skin-tone modifiers,
// flag letters, keycap and joiner marks, variation selectors, and tag characters.
const EMOJI_ORACLE =
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0E\uFE0F\u{E0020}-\u{E007F}]/u;

// Adversarial name pieces: emoji (ZWJ, flags, skin tones, keycaps, tags), many words, odd spaces.
const PIECES = [
  "a", "ghost", "index.ts", ".md", "-", "_", "🎃", "👻", "👩‍👩‍👧", "🇳🇬", "👍🏽", "©", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
  "\u200D", "\uFE0F", " ", "  ", "\t", "\u00A0", "\u3000", "one two three four five six seven eight",
  "x".repeat(60), "é", "日本",
];

const segment = fc
  .oneof(
    fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 10 }).map((p) => p.join("")),
    fc.string({ unit: "grapheme", minLength: 1, maxLength: 12 }),
  )
  .map((s) => s.replace(/\//g, "_"))
  .filter((s) => s.length > 0);

const path = fc
  .tuple(fc.array(segment, { maxLength: 2 }), segment)
  .map(([dirs, base]) => [...dirs, base].join("/"));

interface Scenario {
  projectName: string;
  world: WorldState;
  events: Event[];
  batches: number[];
  batchNowMs: number[];
}

const scenario: fc.Arbitrary<Scenario> = fc
  .record({
    projectName: segment,
    files: fc.uniqueArray(path, { minLength: 1, maxLength: 8 }),
    specs: fc.uniqueArray(segment, { maxLength: 3 }),
    unseen: fc.array(path, { maxLength: 3 }),
    deleteMask: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
  })
  .chain(({ projectName, files, specs, unseen, deleteMask }) => {
    const all = [...new Set([...files, ...specs.map((s) => `.kiro/specs/${s}/tasks.md`)])];
    const kept = all.filter((_, i) => !deleteMask[i % deleteMask.length]);
    const snap = (paths: string[]): Snapshot => ({
      projectName,
      files: paths.map((p) => ({ path: p })),
      omittedFileCount: 0,
      importEdges: [],
      tasks: [],
      testFailures: [],
      secretFindings: [],
    });
    // Second scan drops some files, so everSeenPaths holds deleted paths too.
    const w0 = deriveWorldState(snap(all), null, { nowMs: 0 }).world;
    const world = deriveWorldState(snap(kept), w0, { nowMs: 0 }).world;
    const pathPool = [...all, ...unseen];
    const specPool = [...specs, "ghost spec 🎃"];
    const districtPool = [...world.districts.map((d) => d.id), "no/such 👻 district"];
    const pick = <T,>(pool: T[]) => fc.constantFrom(...pool);
    const event = fc.oneof(
      fc.constant({ type: "first_prompt" as const }),
      fc.constant({ type: "finished" as const }),
      fc.record({ type: fc.constant("citizen_sick" as const), path: pick(pathPool) }),
      fc.record({ type: fc.constant("sickness_spread" as const), path: pick(pathPool), fromPath: pick(pathPool) }),
      fc.record({ type: fc.constant("citizen_healed" as const), path: pick(pathPool) }),
      fc.record({ type: fc.constant("secret_found" as const), path: pick(pathPool), line: fc.nat(500) }),
      fc.record({ type: fc.constant("secret_removed" as const), path: pick(pathPool) }),
      fc.record({ type: fc.constant("district_freed" as const), districtId: pick(districtPool) }),
      fc.record({ type: fc.constant("task_ticked" as const), specName: pick(specPool), line: fc.nat(500) }),
      fc.record({ type: fc.constant("citizen_born" as const), path: pick(pathPool) }),
      fc.record({ type: fc.constant("citizen_died" as const), path: pick(pathPool) }),
    );
    return fc.record({
      projectName: fc.constant(projectName),
      world: fc.constant(world),
      events: fc
        .array(fc.tuple(event, fc.integer({ min: 0, max: 20_000 })), { minLength: 1, maxLength: 25 })
        .map((xs) => xs.map(([e, atMs], seq) => ({ ...e, seq, atMs }) as Event)),
      batches: fc.array(fc.nat(25), { maxLength: 2 }),
      batchNowMs: fc.array(fc.integer({ min: 0, max: 25_000 }), { minLength: 3, maxLength: 3 }),
    });
  });

describe("Property 10: Chronicle entry shape", () => {
  it("every entry is short, emoji-free, anchored on its group's first event, with a real Evidence_Line", () => {
    fc.assert(
      fc.property(scenario, ({ world, events, batches, batchNowMs }) => {
        // Feed events in up to three batches (seq order kept), then close every open group.
        const cuts = [...new Set([0, ...batches.map((b) => Math.min(b, events.length)), events.length])].sort(
          (a, b) => a - b,
        );
        let w = world;
        for (let i = 0; i + 1 < cuts.length; i++) {
          w = reduceChronicle(w, events.slice(cuts[i], cuts[i + 1]), { nowMs: batchNowMs[i % 3]! });
        }
        const maxAt = Math.max(...events.map((e) => e.atMs), ...batchNowMs);
        w = reduceChronicle(w, [], { nowMs: maxAt + 3000 });
        expect(w.chronicleOpen).toEqual([]);

        const bySeq = new Map(events.map((e) => [e.seq, e]));
        const ever = new Set(world.everSeenPaths);
        const current = new Set(world.citizens.map((c) => c.path));
        for (const entry of w.chronicle) {
          expect(countWords(entry.text)).toBeLessThanOrEqual(MAX_ENTRY_WORDS);
          expect(entry.text.trim().split(/\s+/).length).toBeLessThanOrEqual(30);
          expect(hasEmoji(entry.text)).toBe(false);
          expect(EMOJI_ORACLE.test(entry.text)).toBe(false);
          expect(ever.has(entry.evidence.path)).toBe(true);
          if (entry.eventType !== "citizen_died") expect(current.has(entry.evidence.path)).toBe(true);
          const first = bySeq.get(entry.seq);
          expect(first).toBeDefined();
          expect(first!.type).toBe(entry.eventType);
          expect(entry.atMs).toBe(first!.atMs);
        }
      }),
      { numRuns: 200 },
    );
  });
});
