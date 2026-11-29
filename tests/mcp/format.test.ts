import { describe, expect, it } from "vitest";
import { parseServerInfo, parseServerInfoText, pingMatches } from "@core/server-info";
import type { Snapshot } from "@core/types";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { PROMPT_NAME, PROMPT_TEXT } from "../../src/mcp/prompt";
import {
  DECLARE_FINISHED_REFUSAL,
  TOOL_NAMES,
  formatHaunting,
  formatWorldStatus,
  hauntingItems,
  worldStatus,
} from "../../src/mcp/tools";

const snapshot: Snapshot = {
  projectName: "p",
  files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }, { path: "tests/a.test.ts" }],
  omittedFileCount: 0,
  importEdges: [
    { from: "tests/a.test.ts", to: "src/a.ts" },
    { from: "src/b.ts", to: "src/a.ts" },
  ],
  tasks: [
    { specName: "demo", line: 3, text: "Do the thing", done: false, optional: false },
    { specName: "demo", line: 4, text: "Done thing", done: true, optional: false },
  ],
  testFailures: [
    {
      testFile: "tests/a.test.ts",
      message: "expected 1 to be 2",
      stackFrames: [{ path: "src/a.ts", line: 42 }],
    },
  ],
  secretFindings: [{ path: "src/c.ts", line: 7, pattern: "AWS access key" }],
};

const world = deriveWorldState(snapshot, null, { nowMs: 0 }).world;

describe("whats_haunting formatting", () => {
  it("lists every problem with real path, line, and description", () => {
    const items = hauntingItems({ snapshot, world });
    expect(items).toEqual([
      { path: "src/a.ts", line: 42, description: "Failing test tests/a.test.ts breaks here: expected 1 to be 2" },
      { path: "src/b.ts", line: null, description: "Sick because it imports sick file src/a.ts" },
      { path: "src/c.ts", line: 7, description: "Possible secret (AWS access key)" },
      { path: ".kiro/specs/demo/tasks.md", line: 3, description: "Unticked task in spec demo: Do the thing" },
    ]);
    const text = formatHaunting(items);
    expect(text.split("\n")).toEqual([
      "4 problems haunting this project:",
      "- src/a.ts:42 - Failing test tests/a.test.ts breaks here: expected 1 to be 2",
      "- src/b.ts - Sick because it imports sick file src/a.ts",
      "- src/c.ts:7 - Possible secret (AWS access key)",
      "- .kiro/specs/demo/tasks.md:3 - Unticked task in spec demo: Do the thing",
    ]);
  });

  it("does not depend on the Phase", () => {
    const cursed = applyPromptSignal(world, { nowMs: 1 }).world;
    expect(cursed.phase).toBe("cursed");
    expect(hauntingItems({ snapshot, world: cursed })).toEqual(hauntingItems({ snapshot, world }));
  });

  it("returns an empty list and a clear text when nothing is wrong", () => {
    const clean: Snapshot = { ...snapshot, importEdges: [], tasks: [], testFailures: [], secretFindings: [] };
    const items = hauntingItems({ snapshot: clean, world: deriveWorldState(clean, null, { nowMs: 0 }).world });
    expect(items).toEqual([]);
    expect(formatHaunting(items)).toBe("Nothing is haunting this project. There are no problems.");
  });
});

describe("world_status", () => {
  it("reports the counts and flags of the real state", () => {
    const s = worldStatus({ snapshot, world });
    expect(s).toMatchObject({
      phase: "cozy",
      fileCount: 4,
      sickCitizenCount: 3,
      untickedTaskCount: 1,
      secretFindingCount: 1,
      finished: false,
    });
    expect(s.districtCount).toBe(world.districts.length);
    expect(formatWorldStatus(s)).toContain("Unticked tasks: 1");
  });
});

describe("declare_finished and prompt", () => {
  it("exposes the three tools and the prompt", () => {
    expect(TOOL_NAMES).toEqual(["whats_haunting", "world_status", "declare_finished"]);
    expect(PROMPT_NAME).toBe("whats-haunting-my-world");
    expect(PROMPT_TEXT).toContain("whats_haunting");
  });

  it("refuses: only the user can declare the project finished", () => {
    expect(DECLARE_FINISHED_REFUSAL).toMatch(/^Only the user can declare the project finished/);
    expect(DECLARE_FINISHED_REFUSAL).toContain("does not set the Finished flag");
  });
});

describe("core server-info parser", () => {
  const info = { app: "haunted-chronicle", pid: 42, port: 4173, projectRoot: "/p", startedAt: 1 };
  it("accepts a valid file and a starting file, rejects malformed ones", () => {
    expect(parseServerInfo(info)).toEqual(info);
    expect(parseServerInfo({ ...info, port: null })?.port).toBeNull();
    expect(parseServerInfo({ ...info, app: "other" })).toBeUndefined();
    expect(parseServerInfo({ ...info, port: 70000 })).toBeUndefined();
    expect(parseServerInfoText("{not json")).toBeUndefined();
  });
  it("matches a ping only for the same app and project root", () => {
    expect(pingMatches({ app: "haunted-chronicle", projectRoot: "/p", pid: 1 }, "/p")).toBe(true);
    expect(pingMatches({ app: "haunted-chronicle", projectRoot: "/q", pid: 1 }, "/p")).toBe(false);
    expect(pingMatches(null, "/p")).toBe(false);
  });
});
