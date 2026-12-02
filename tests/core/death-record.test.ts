// Death records (task 23.25): the facts a tombstone keeps, saved and restored, and validated.
import { describe, expect, it } from "vitest";
import { parseStateResponse } from "../../src/core/api";
import { parseStory, printStory, sameStory, seedWorld, storyOf, type PersistedStory } from "../../src/core/persisted";
import { deriveWorldState } from "../../src/core/world";
import type { Snapshot, Tombstone } from "../../src/core/types";

const snap = (paths: string[]): Snapshot => ({
  projectName: "p",
  files: paths.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});

const base: PersistedStory = {
  version: 1,
  projectRoot: "/p",
  phase: "cursed",
  jinxSeq: 0,
  nextSeq: 3,
  chronicle: [],
  chronicleOpen: [],
  tombstones: [],
  finished: false,
  savedAtMs: 40,
};
const tomb = (extra: Record<string, unknown> = {}) => ({ path: "rain.ts", tile: { q: 1, r: 2 }, diedAtEventSeq: 1, atMs: 100, ...extra });
const withTomb = (t: unknown): unknown => ({ ...base, tombstones: [t] });

describe("deriveWorldState death facts", () => {
  const born = deriveWorldState(snap(["a.ts", "rain.ts"]), null, { nowMs: 10 }).world;

  it("records the facts of a file that dies, and only valid ones", () => {
    const { world } = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 }, undefined, {
      "rain.ts": { firstSeenAtMs: 20, sizeBytes: 1229.7, importedByCount: 2 },
    });
    expect(world.tombstones).toEqual([
      expect.objectContaining({ path: "rain.ts", atMs: 100, firstSeenAtMs: 20, sizeBytes: 1229, importedByCount: 2 }),
    ]);
    const bad = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 }, undefined, {
      "rain.ts": { firstSeenAtMs: Number.NaN, sizeBytes: -1, importedByCount: Infinity },
    });
    expect(Object.keys(bad.world.tombstones[0]!).sort()).toEqual(["atMs", "diedAtEventSeq", "path", "tile"]);
  });

  it("clamps a first-seen time after the death to the death", () => {
    const { world } = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 }, undefined, { "rain.ts": { firstSeenAtMs: 500 } });
    expect(world.tombstones[0]!.firstSeenAtMs).toBe(100);
  });

  it("gives no facts without facts, and keeps them on later derivations", () => {
    const plain = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 });
    expect(plain.world.tombstones[0]).not.toHaveProperty("sizeBytes");
    const dead = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 }, undefined, { "rain.ts": { sizeBytes: 5 } }).world;
    const later = deriveWorldState(snap(["a.ts", "b.ts"]), dead, { nowMs: 200 }).world;
    expect(later.tombstones[0]).toMatchObject({ path: "rain.ts", sizeBytes: 5 });
    // Only the files that die in this derivation read facts; an unrelated key changes nothing.
    const other = deriveWorldState(snap(["a.ts"]), born, { nowMs: 100 }, undefined, { "zzz.ts": { sizeBytes: 9 }, constructor: { sizeBytes: 9 } } as never);
    expect(other.world.tombstones[0]).not.toHaveProperty("sizeBytes");
  });
});

describe("saved tombstone facts", () => {
  const full: Tombstone = { path: "rain.ts", tile: { q: 1, r: 2 }, diedAtEventSeq: 1, atMs: 100, firstSeenAtMs: 20, sizeBytes: 340, importedByCount: 2 };

  it("round-trips through printStory and parseStory, in a stable order", () => {
    const story: PersistedStory = { ...base, tombstones: [full], fileFirstSeen: { "b.ts": 5, "a.ts": 4 } };
    const text = printStory(story);
    expect(Object.keys(JSON.parse(text).tombstones[0])).toEqual(["path", "tile", "diedAtEventSeq", "atMs", "firstSeenAtMs", "sizeBytes", "importedByCount"]);
    expect(Object.keys(JSON.parse(text).fileFirstSeen)).toEqual(["a.ts", "b.ts"]);
    const parsed = parseStory(text);
    expect("story" in parsed && parsed.story.tombstones).toEqual([full]);
    expect("story" in parsed && parsed.story.fileFirstSeen).toEqual({ "a.ts": 4, "b.ts": 5 });
    expect(printStory((parsed as { story: PersistedStory }).story)).toBe(text);
  });

  it("restores them into the seed world and compares them", () => {
    const story: PersistedStory = { ...base, tombstones: [full] };
    expect(seedWorld(story).tombstones).toEqual([full]);
    const a = seedWorld(story);
    const b = { ...a, tombstones: [{ ...full, sizeBytes: 341 }] };
    expect(sameStory(a, a)).toBe(true);
    expect(sameStory(a, b)).toBe(false);
  });

  it("loads an old file without the facts, and prints none", () => {
    const parsed = parseStory(JSON.stringify(withTomb(tomb())));
    expect("story" in parsed && parsed.story.tombstones).toEqual([tomb()]);
    expect(printStory((parsed as { story: PersistedStory }).story)).not.toContain("sizeBytes");
    expect(printStory((parsed as { story: PersistedStory }).story)).not.toContain("fileFirstSeen");
  });

  it("storyOf carries the first-seen record", () => {
    const w = seedWorld({ ...base, tombstones: [full] });
    expect(storyOf(w, "/p", 1, { "a.ts": 3 }).fileFirstSeen).toEqual({ "a.ts": 3 });
    expect(storyOf(w, "/p", 1)).not.toHaveProperty("fileFirstSeen");
  });

  it.each<[string, unknown]>([
    ["negative size", withTomb(tomb({ sizeBytes: -1 }))],
    ["fractional size", withTomb(tomb({ sizeBytes: 1.5 }))],
    ["NaN size (null)", withTomb(tomb({ sizeBytes: null }))],
    ["negative count", withTomb(tomb({ importedByCount: -2 }))],
    ["string count", withTomb(tomb({ importedByCount: "2" }))],
    ["negative first seen", withTomb(tomb({ firstSeenAtMs: -1 }))],
    ["first seen after death", withTomb(tomb({ firstSeenAtMs: 101 }))],
    ["first-seen record not an object", { ...base, fileFirstSeen: [] }],
    ["negative first-seen entry", { ...base, fileFirstSeen: { "a.ts": -1 } }],
    ["NaN first-seen entry (null)", { ...base, fileFirstSeen: { "a.ts": null } }],
  ])("rejects %s without throwing", (_n, input) => {
    expect(parseStory(input)).toHaveProperty("error");
  });

  it("accepts first seen equal to the death, and zeros", () => {
    expect(parseStory(withTomb(tomb({ firstSeenAtMs: 100, sizeBytes: 0, importedByCount: 0 })))).toHaveProperty("story");
  });
});

describe("/api/state tombstone facts", () => {
  const state = (t: unknown) => ({
    snapshot: snap(["a.ts"]),
    world: { ...deriveWorldState(snap(["a.ts"]), null, { nowMs: 1 }).world, tombstones: [t] },
    problems: [],
    serverTimeMs: 1,
  });
  it("accepts facts and old tombstones, and rejects bad ones", () => {
    expect(parseStateResponse(state(tomb({ firstSeenAtMs: 5, sizeBytes: 3, importedByCount: 1 })))).toHaveProperty("response");
    expect(parseStateResponse(state(tomb()))).toHaveProperty("response");
    expect(parseStateResponse(state(tomb({ sizeBytes: -3 })))).toHaveProperty("error");
    expect(parseStateResponse(state(tomb({ firstSeenAtMs: 999 })))).toHaveProperty("error");
  });
});
