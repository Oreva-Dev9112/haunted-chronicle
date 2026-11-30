// Main-loop end-to-end test (task 23.2): one ordered scenario on a fresh temp fixture project,
// driven through the built CLI. Never touches this repo's files, `.haunted/`, or the demo recording.
// **Validates: Requirements 8.4, 10.8, 12.1, 12.3, 13.2, 13.3, 16.3, 22.2**
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { StateResponse } from "@core/api";
import type { ChronicleEntry, EventType } from "@core/types";
import { cozyView, cursedView } from "@core/view";
import { FIXTURE_FILES, TASKS_FILE, startHarness, type Harness } from "./harness";

/** The scenario waits for several debounced test runs (2 s + a Vitest run each) and Chronicle flushes (3 s). */
const MAIN_LOOP_TIMEOUT_MS = 150_000;
const SETUP_TIMEOUT_MS = 60_000;
/** Bound for one automatic test-runner cycle (debounce, Vitest run, report, rescan). */
const RUN_WAIT_MS = 45_000;
/** Bound for a Chronicle group to close and stream. */
const CHRONICLE_WAIT_MS = 15_000;

const MATH = "src/lib/math.ts";
const CALC = "src/app/calc.ts";
const FORMAT = "src/app/format.ts";
const MATH_TEST = "tests/math.test.ts";
const CALC_TEST = "tests/calc.test.ts";
/** Line 2 of the broken `src/lib/math.ts` throws, so the stack frame lands inside the project. */
const BROKEN_MATH = 'export function add(a: number, b: number): number {\n  throw new Error("add is broken " + (a + b));\n}\n';
const BROKEN_LINE = 2;

let h: Harness | undefined;

beforeAll(async () => {
  h = await startHarness();
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await h?.cleanup();
}, SETUP_TIMEOUT_MS);

const sickPaths = (s: StateResponse): string[] => s.world.citizens.filter((c) => c.sick).map((c) => c.path).sort();
const district = (s: StateResponse, id: string) => {
  const d = s.world.districts.find((x) => x.id === id);
  if (!d) throw new Error(`no district ${id}; districts: ${s.world.districts.map((x) => x.id).join(", ")}`);
  return d;
};
const entriesAfterJinx = (s: StateResponse, type: EventType): ChronicleEntry[] =>
  s.world.chronicle.filter((e) => e.eventType === type && s.world.jinxSeq !== null && e.seq > s.world.jinxSeq);

test(
  "cozy village, JINX, breakage and spread, MCP haunting, heal, freed districts, user declaration, all lit",
  async () => {
    const harness = h!;
    const timings: string[] = [];
    let t0 = Date.now();
    const lap = (name: string) => {
      const now = Date.now();
      timings.push(`${name}: ${now - t0} ms`);
      t0 = now;
    };
    const finishStatus = async () =>
      (await (await fetch(`${harness.baseUrl}/api/finish-status`, { signal: AbortSignal.timeout(3000) })).json()) as {
        finished: boolean;
        canFinish: boolean;
      };

    try {
      // 1. Happy village in the cozy phase; the real state is hidden from the Cozy view only.
      const deadline = Date.now() + RUN_WAIT_MS;
      while (!existsSync(join(harness.root, ".haunted/test-results.json")) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
      }
      let s = await harness.waitForState(
        (x) => x.snapshot.files.some((f) => f.path === FORMAT) && x.snapshot.testFailures.length === 0,
        RUN_WAIT_MS,
      );
      expect(s.world.phase).toBe("cozy");
      expect(s.world.jinxSeq).toBeNull();
      expect(sickPaths(s)).toEqual([]);
      const cozy = cozyView(s.world);
      expect(cozy.citizens.map((c) => c.path)).toEqual(expect.arrayContaining([MATH, CALC, FORMAT, MATH_TEST, CALC_TEST]));
      expect(cozy.citizens.every((c) => c.face === "happy" && c.expression === "happy" && !c.gravestone)).toBe(true);
      expect(cozy.districts.every((d) => !d.dark && !d.redGlow)).toBe(true);
      expect(cozy.castle.dark).toBe(false);
      // The real state: tasks naming src/lib and src/app darken those Districts, the pathless one the Castle.
      const cursed0 = cursedView(s.world);
      expect(cursed0.districts.find((d) => d.id === "src/lib")?.dark).toBe(true);
      expect(cursed0.districts.find((d) => d.id === "src/app")?.dark).toBe(true);
      expect(cursed0.castle.dark).toBe(true);
      expect(district(s, "src/lib").dark).toBe(true);
      expect(s.world.castle.dark).toBe(true);
      const taskProblems = s.problems.filter((p) => p.kind === "task");
      expect(taskProblems.map((p) => [p.path, p.line])).toEqual([
        [TASKS_FILE, 3],
        [TASKS_FILE, 4],
        [TASKS_FILE, 5],
      ]);
      lap("1 cozy village");

      // 2. The first prompt through the hook triggers JINX once; a second prompt changes nothing.
      const first = await harness.sendPrompt();
      expect(first).toMatchObject({ code: 0, stdout: "", stderr: "" });
      s = await harness.waitForState((x) => x.world.phase === "cursed");
      const jinxSeq = s.world.jinxSeq;
      expect(jinxSeq).not.toBeNull();
      s = await harness.waitForState((x) => x.world.chronicle.some((e) => e.eventType === "first_prompt"), CHRONICLE_WAIT_MS);
      const second = await harness.sendPrompt();
      expect(second.code).toBe(0);
      await new Promise((r) => setTimeout(r, 500));
      s = await harness.getState();
      expect(s.world.phase).toBe("cursed");
      expect(s.world.jinxSeq).toBe(jinxSeq);
      expect(s.world.chronicle.filter((e) => e.eventType === "first_prompt")).toHaveLength(1);
      lap("2 JINX");

      // 3. A source edit breaks the tests; sickness starts in the edited file and spreads to importers.
      await harness.editFile(MATH, BROKEN_MATH);
      s = await harness.waitForState((x) => x.snapshot.testFailures.length > 0 && sickPaths(x).includes(FORMAT), RUN_WAIT_MS);
      expect(s.snapshot.testFailures.map((f) => f.testFile).sort()).toEqual([CALC_TEST, MATH_TEST]);
      expect(sickPaths(s)).toEqual([CALC, FORMAT, MATH, CALC_TEST, MATH_TEST].sort());
      const sources = s.problems.filter((p) => p.kind === "sickness_source");
      expect(sources.length).toBeGreaterThan(0);
      expect(sources.every((p) => p.path === MATH && p.line === BROKEN_LINE)).toBe(true);
      expect(
        s.problems.filter((p) => p.kind === "sick_by_import").map((p) => [p.path, p.description]),
      ).toEqual([
        [CALC, `Sick because it imports sick file ${MATH}`],
        [FORMAT, `Sick because it imports sick file ${CALC}`],
      ]);
      const sickView = cursedView(s.world);
      expect(sickView.districts.find((d) => d.id === "src/lib")?.redGlow).toBe(true);
      expect(sickView.districts.find((d) => d.id === "src/app")?.redGlow).toBe(true);
      const mathView = sickView.citizens.find((c) => c.path === MATH)!;
      expect(mathView).toMatchObject({ face: "sick", redTint: true, houseState: "broken" });
      // Concealment stays presentation only.
      expect(cozyView(s.world).citizens.every((c) => c.face === "happy" && !c.redTint)).toBe(true);
      lap("3 breakage and spread");

      // 4. whats_haunting names the real file and the real failing line.
      const brokenLineText = (await harness.readFixture(MATH)).split("\n")[BROKEN_LINE - 1];
      expect(brokenLineText).toContain("throw new Error");
      const haunting = await harness.callMcp("whats_haunting");
      expect(haunting.isError).toBe(false);
      expect(haunting.text).toContain(`- ${MATH}:${BROKEN_LINE} - Failing test`);
      expect(haunting.text).toContain(`- ${CALC} - Sick because it imports sick file ${MATH}`);
      expect(haunting.text).toContain(`- ${FORMAT} - Sick because it imports sick file ${CALC}`);
      expect(haunting.text).toContain(`- ${TASKS_FILE}:3 - Unticked task`);
      lap("4 whats_haunting");

      // 5. The fix heals the Citizens; ticking the District tasks frees src/lib and src/app.
      await harness.editFile(MATH, FIXTURE_FILES[MATH]!);
      s = await harness.waitForState((x) => x.snapshot.testFailures.length === 0 && sickPaths(x).length === 0, RUN_WAIT_MS);
      s = await harness.waitForState((x) => entriesAfterJinx(x, "citizen_healed").length > 0, CHRONICLE_WAIT_MS);
      const healed = entriesAfterJinx(s, "citizen_healed");
      expect(healed.every((e) => s.world.citizens.some((c) => c.path === e.evidence.path))).toBe(true);
      expect(cursedView(s.world).chronicle?.some((e) => e.eventType === "citizen_healed")).toBe(true);
      await harness.tickTask("Add subtraction to src/lib");
      await harness.tickTask("Show totals from src/app");
      s = await harness.waitForState((x) => district(x, "src/lib").freed && district(x, "src/app").freed);
      s = await harness.waitForState((x) => entriesAfterJinx(x, "district_freed").length > 0, CHRONICLE_WAIT_MS);
      const freedView = cursedView(s.world);
      for (const id of ["src/lib", "src/app"]) {
        expect(freedView.districts.find((d) => d.id === id)).toMatchObject({ dark: false, redGlow: false, lanterns: true });
      }
      expect(freedView.castle.dark).toBe(true);
      expect((await finishStatus()).canFinish).toBe(false);
      lap("5 heal and free");

      // 6. The last required task is ticked; the optional task stays unticked and does not block.
      await harness.tickTask("Write the release notes");
      s = await harness.waitForState((x) => !x.world.castle.dark && x.snapshot.tasks.every((t) => t.done || t.optional));
      const optional = s.snapshot.tasks.filter((t) => t.optional);
      expect(optional.map((t) => [t.line, t.done])).toEqual([[6, false]]);
      expect(s.problems).toEqual([]);
      expect(await finishStatus()).toEqual({ finished: false, canFinish: true });
      lap("6 last task");

      // 7. Only the user's declaration with the page token sets the Finished flag.
      const refusal = await harness.callMcp("declare_finished");
      expect(refusal.isError).toBe(false);
      expect(refusal.text).toContain("Only you can declare this project finished");
      expect((await harness.getState()).world.finished).toBe(false);
      expect((await finishStatus()).finished).toBe(false);
      const noToken = await fetch(`${harness.baseUrl}/api/finish`, {
        method: "POST",
        headers: { origin: harness.baseUrl },
        signal: AbortSignal.timeout(3000),
      });
      expect(noToken.status).toBe(403);
      expect((await harness.getState()).world.finished).toBe(false);
      const declared = await harness.declareFinished(await harness.readToken());
      expect(declared).toEqual({ status: 200, body: { finished: true } });
      s = await harness.waitForState((x) => x.world.finished && x.world.chronicle.some((e) => e.eventType === "finished"), CHRONICLE_WAIT_MS);
      expect(entriesAfterJinx(s, "finished")).toHaveLength(1);
      expect((await harness.callMcp("declare_finished")).text).toContain("already declared this project finished");
      lap("7 user declaration");

      // 8. All Districts are lit, with no dark or sick styling anywhere.
      const lit = cursedView(s.world);
      expect(lit.finished).toBe(true);
      expect(lit.districts.length).toBe(s.world.districts.length);
      for (const d of lit.districts) {
        expect(d, d.id).toMatchObject({ dark: false, redGlow: false, lanterns: true });
        expect(d.decor, d.id).not.toBeNull();
      }
      expect(lit.castle).toEqual({ dark: false, whiteEyes: false });
      expect(lit.citizens.every((c) => c.face === "happy" && !c.redTint && !c.gravestone && c.houseState === "normal")).toBe(true);
      lap("8 all lit");
    } catch (err) {
      throw new Error(`${err instanceof Error ? err.message : String(err)}\n\ntimings: ${timings.join(", ")}\n\nserver output:\n${harness.serverOutput()}`, {
        cause: err,
      });
    } finally {
      console.log(`main-loop timings: ${timings.join(", ")}`);
    }
  },
  MAIN_LOOP_TIMEOUT_MS,
);
