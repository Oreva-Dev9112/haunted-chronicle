import { describe, expect, it } from "vitest";
import { parseStory, printStory, seedWorld, storyOf, type PersistedStory } from "../../src/core/persisted";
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
  finished: false,
  savedAtMs: 40,
};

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
      ["chronicle", "chronicleOpen", "finished", "jinxSeq", "nextSeq", "phase", "projectRoot", "savedAtMs", "version"],
    );
    expect(parseStory(printStory(s))).toEqual({ story: { ...s, chronicleOpen: [] } });
  });
});
