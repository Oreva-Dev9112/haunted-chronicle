import { describe, expect, it } from "vitest";
import { parseStory, printStory, sameStory, seedWorld, storyOf, type PersistedStory } from "../../src/core/persisted";
import { applyPromptSignal, deriveWorldState, initialWorldState } from "../../src/core/world";
import type { Snapshot } from "../../src/core/types";

const story: PersistedStory = {
  version: 1,
  projectRoot: "/p",
  phase: "cursed",
  jinxSeq: 0,
  nextSeq: 3,
  chronicle: [
    { seq: 0, atMs: 10, eventType: "first_prompt", text: "The village fell.", evidence: { path: "a.ts" }, representedCount: 1 },
    { seq: 1, atMs: 20, eventType: "secret_found", text: "A grave.", evidence: { path: "k.ts", line: 4, detail: "secret found" }, representedCount: 1 },
  ],
  chronicleOpen: [{ type: "citizen_born", anchorAtMs: 30, events: [{ type: "citizen_born", seq: 2, atMs: 30, path: "b.ts" }] }],
  tombstones: [],
  finished: false,
  savedAtMs: 40,
};

const tomb = (path: string, q = 5, r = 5) => ({ path, tile: { q, r }, diedAtEventSeq: 1, atMs: 25 });
const snapshot = (): Snapshot => ({
  projectName: "p",
  files: [{ path: "a.ts" }],
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
});

describe("persisted story codec", () => {
  it("round-trips and prints stable 2-space JSON", () => {
    const text = printStory(story);
    expect(text).toBe(JSON.stringify(story, null, 2) + "\n");
    expect(parseStory(text)).toEqual({ story });
    expect(printStory((parseStory(text) as { story: PersistedStory }).story)).toBe(text);
  });

  it("drops unknown fields when printing", () => {
    const extra = { ...story, citizens: [{ path: "x" }], token: "t" } as PersistedStory;
    expect(printStory(extra)).not.toContain("citizens");
    expect(printStory(extra)).not.toContain('"token"');
  });

  it.each<[string, unknown]>([
    ["not JSON", "{"],
    ["array root", "[]"],
    ["wrong version", { ...story, version: 2 }],
    ["empty projectRoot", { ...story, projectRoot: "" }],
    ["bad phase", { ...story, phase: "dusk" }],
    ["jinxSeq while cozy", { ...story, phase: "cozy", jinxSeq: 0 }],
    ["no jinxSeq while cursed", { ...story, jinxSeq: null }],
    ["jinxSeq past nextSeq", { ...story, jinxSeq: 3 }],
    ["negative nextSeq", { ...story, nextSeq: -1 }],
    ["chronicle seq past nextSeq", { ...story, nextSeq: 1, jinxSeq: 0, chronicleOpen: [] }],
    ["bad entry", { ...story, chronicle: [{ seq: 0 }] }],
    ["bad event type", { ...story, chronicle: [{ ...story.chronicle[0], eventType: "nope" }] }],
    ["bad open group", { ...story, chronicleOpen: [{ type: "citizen_born" }] }],
    ["finished while cozy", { ...story, phase: "cozy", jinxSeq: null, finished: true }],
    ["tombstones not an array", { ...story, tombstones: {} }],
    ["tombstone without tile", { ...story, tombstones: [{ path: "x.ts", diedAtEventSeq: 0, atMs: 1 }] }],
    ["tombstone empty path", { ...story, tombstones: [{ ...tomb("x.ts"), path: "" }] }],
    ["tombstone fractional tile", { ...story, tombstones: [{ ...tomb("x.ts"), tile: { q: 0.5, r: 0 } }] }],
    ["tombstone negative atMs", { ...story, tombstones: [{ ...tomb("x.ts"), atMs: -1 }] }],
    ["tombstone seq past nextSeq", { ...story, tombstones: [{ ...tomb("x.ts"), diedAtEventSeq: 3 }] }],
    ["duplicate tombstone path", { ...story, tombstones: [tomb("x.ts"), tomb("x.ts")] }],
    ["missing savedAtMs", { ...story, savedAtMs: undefined }],
  ])("rejects %s without throwing", (_name, input) => {
    expect(parseStory(input)).toMatchObject({ error: expect.stringContaining("invalid field") });
  });

  it("seeds the first derivation without births, and continues seqs after the saved ones", () => {
    const snap = snapshot();
    const first = deriveWorldState(snap, null, { nowMs: 50 }, seedWorld(story));
    expect(first.events).toEqual([]);
    expect(first.world).toMatchObject({ phase: "cursed", jinxSeq: 0, nextSeq: 3, chronicle: story.chronicle });
    expect(first.world.tombstones).toEqual([]);
    const second = deriveWorldState({ ...snap, files: [...snap.files, { path: "c.ts" }] }, first.world, { nowMs: 60 });
    expect(second.events.map((e) => e.seq)).toEqual([3]);
  });

  it("clears a restored finished flag when the world is dirty, keeps it when clean", () => {
    const done = { ...story, finished: true };
    const clean = snapshot();
    const dirty: Snapshot = { ...clean, secretFindings: [{ path: "a.ts", line: 1, pattern: "api-key" }] };
    expect(deriveWorldState(clean, null, { nowMs: 1 }, seedWorld(done)).world.finished).toBe(true);
    expect(deriveWorldState(dirty, null, { nowMs: 1 }, seedWorld(done)).world.finished).toBe(false);
  });

  it("storyOf keeps only story fields", () => {
    const w = applyPromptSignal(initialWorldState(), { nowMs: 5 }).world;
    const s = storyOf(w, "/p", 9);
    expect(Object.keys(s).sort()).toEqual(
      ["chronicle", "chronicleOpen", "finished", "jinxSeq", "nextSeq", "phase", "projectRoot", "savedAtMs", "tombstones", "version"],
    );
    expect(parseStory(printStory(s))).toEqual({ story: { ...s, chronicleOpen: [] } });
  });
  it("prints tombstones sorted by path, and loads older files without them as empty", () => {
    const text = printStory({ ...story, tombstones: [tomb("z.ts"), tomb("b.ts", 6, 6)] });
    const parsed = (parseStory(text) as { story: PersistedStory }).story;
    expect(parsed.tombstones!.map((t) => t.path)).toEqual(["b.ts", "z.ts"]);
    expect(parsed.tombstones![0]).toEqual(tomb("b.ts", 6, 6));
    const { tombstones: _t, ...old } = story;
    expect(parseStory(old)).toEqual({ story: { ...story, tombstones: [] } });
  });
  it("sameStory notices a tombstone appearing or disappearing", () => {
    const a = seedWorld({ ...story, tombstones: [tomb("x.ts")] });
    const b = { ...a, tombstones: a.tombstones.map((t) => ({ ...t, tile: { ...t.tile } })) };
    expect(sameStory(a, b)).toBe(true);
    expect(sameStory(a, { ...a, tombstones: [] })).toBe(false);
    expect(sameStory(a, { ...a, tombstones: [{ ...a.tombstones[0]!, atMs: 26 }] })).toBe(false);
  });
  it("the first derivation keeps restored tombstones as markers on free tiles", () => {
    const seeded = seedWorld({ ...story, tombstones: [tomb("gone.ts")] });
    const { world, events } = deriveWorldState(snapshot(), null, { nowMs: 50 }, seeded);
    expect(events).toEqual([]);
    expect(world.tombstones).toEqual([tomb("gone.ts")]);
    expect(world.everSeenPaths).toContain("gone.ts");
    expect(world.citizens.map((c) => c.path)).toEqual(["a.ts"]);
    expect(world.citizens.some((c) => c.tile.q === 5 && c.tile.r === 5)).toBe(false);
  });
  it("keeps tombstone tiles free of houses even when the layout would use them", () => {
    const files = Array.from({ length: 30 }, (_, i) => ({ path: `f${i}.ts` }));
    const plain = deriveWorldState({ ...snapshot(), files }, null, { nowMs: 1 }).world;
    const t = plain.citizens[3]!.tile;
    const seeded = seedWorld({ ...story, tombstones: [{ ...tomb("gone.ts"), tile: { ...t } }] });
    const w = deriveWorldState({ ...snapshot(), files }, null, { nowMs: 1 }, seeded).world;
    expect(w.tombstones.map((x) => x.path)).toEqual(["gone.ts"]);
    expect(w.citizens.some((c) => c.tile.q === t.q && c.tile.r === t.r)).toBe(false);
    expect(w.citizens).toHaveLength(30);
  });
  it("drops a restored tombstone whose file exists again, without a birth", () => {
    const seeded = seedWorld({ ...story, tombstones: [tomb("a.ts"), tomb("gone.ts")] });
    const { world, events } = deriveWorldState(snapshot(), null, { nowMs: 50 }, seeded);
    expect(events).toEqual([]);
    expect(world.tombstones.map((t) => t.path)).toEqual(["gone.ts"]);
  });
  it("records the death time on a new tombstone", () => {
    const w0 = deriveWorldState(snapshot(), null, { nowMs: 1 }).world;
    const w1 = deriveWorldState({ ...snapshot(), files: [] }, w0, { nowMs: 77 }).world;
    expect(w1.tombstones[0]).toMatchObject({ path: "a.ts", atMs: 77 });
  });
});
