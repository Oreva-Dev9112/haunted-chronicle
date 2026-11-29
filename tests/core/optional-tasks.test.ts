import { describe, expect, it } from "vitest";
import { deriveProblems } from "@core/problems";
import { parseSnapshot, printSnapshot } from "@core/snapshot";
import type { Snapshot, TaskRecord } from "@core/types";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { parseTasksMarkdown } from "../../src/server/scanner/tasks";
import { formatHaunting, formatWorldStatus, hauntingItems, optionalUntickedCount, worldStatus } from "../../src/mcp/tools";

const task = (over: Partial<TaskRecord>): TaskRecord => ({
  specName: "s",
  line: 1,
  text: "Edit src/a.ts",
  done: false,
  optional: false,
  ...over,
});
const snap = (tasks: TaskRecord[]): Snapshot => ({
  projectName: "p",
  files: [{ path: "src/a.ts" }],
  omittedFileCount: 0,
  importEdges: [],
  tasks,
  testFailures: [],
  secretFindings: [],
});
const derive = (s: Snapshot) => deriveWorldState(s, null, { nowMs: 0 }).world;

describe("optional tasks", () => {
  it("parses the `*` after the checkbox", () => {
    const md = "- [ ]* 1. Opt\n- [x]* 2. Opt done\n- [ ] 3. Req\n  - [ ]*  4.1 Nested opt\n";
    expect(parseTasksMarkdown("s", md)).toEqual([
      { specName: "s", line: 1, text: "1. Opt", done: false, optional: true },
      { specName: "s", line: 2, text: "2. Opt done", done: true, optional: true },
      { specName: "s", line: 3, text: "3. Req", done: false, optional: false },
      { specName: "s", line: 4, text: "4.1 Nested opt", done: false, optional: true },
    ]);
  });

  it("does not darken a district, block freed status, or appear as a problem", () => {
    const s = snap([task({ optional: true })]);
    const w = derive(s);
    expect(w.districts.find((d) => d.id === "src")).toMatchObject({ dark: false, freed: true });
    expect(w.openTaskIds).toEqual([]);
    expect(deriveProblems(s, w)).toEqual([]);
  });

  it("does not darken the castle", () => {
    const w = derive(snap([task({ optional: true, text: "Write docs" })]));
    expect(w.castle.dark).toBe(false);
  });

  it("an unticked required task still darkens", () => {
    const w = derive(snap([task({})]));
    expect(w.districts[0]!.dark).toBe(true);
    expect(w.castle.dark).toBe(false);
  });

  it("does not clear the finished flag", () => {
    const cursed = applyPromptSignal(derive(snap([])), { nowMs: 0 }).world;
    const done = { ...cursed, finished: true };
    const next = deriveWorldState(snap([task({ optional: true })]), done, { nowMs: 1 }).world;
    expect(next.finished).toBe(true);
  });

  it("accepts snapshots without the field (default false) and round-trips it", () => {
    const old = JSON.stringify({ ...snap([]), tasks: [{ specName: "s", line: 1, text: "t", done: false }] });
    const r = parseSnapshot(old);
    if ("error" in r) throw new Error(r.error);
    expect(r.snapshot.tasks[0]!.optional).toBe(false);
    const s = snap([task({ optional: true })]);
    const again = parseSnapshot(printSnapshot(s));
    expect(again).toEqual({ snapshot: s });
  });
});

describe("optional tasks in MCP output", () => {
  const s = snap([task({ line: 1, optional: true }), task({ line: 2, optional: true, text: "More" })]);
  const w = derive(s);

  it("whats_haunting keeps the empty message and adds a separate count line", () => {
    const items = hauntingItems({ snapshot: s, world: w });
    expect(items).toEqual([]);
    expect(optionalUntickedCount(s)).toBe(2);
    expect(formatHaunting(items, 2).split("\n")).toEqual([
      "Nothing is haunting this project. There are no problems.",
      "2 optional tasks unticked (not problems)",
    ]);
  });

  it("whats_haunting puts the count after the problem list", () => {
    const text = formatHaunting([{ path: "src/a.ts", line: 1, description: "x" }], 1);
    expect(text.split("\n")).toEqual([
      "1 problem haunting this project:",
      "- src/a.ts:1 - x",
      "",
      "1 optional task unticked (not problems)",
    ]);
  });

  it("world_status reports the counts separately", () => {
    const st = worldStatus({ snapshot: s, world: w });
    expect(st.untickedTaskCount).toBe(0);
    expect(st.optionalUntickedTaskCount).toBe(2);
    expect(formatWorldStatus(st)).toContain("Optional unticked tasks: 2 (not problems)");
  });
});
