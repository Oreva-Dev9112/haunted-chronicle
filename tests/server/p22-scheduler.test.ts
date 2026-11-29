import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEBOUNCE_MS,
  initialSchedulerState,
  reduceScheduler,
  startupEvent,
  type SchedulerState,
} from "../../src/server/test-runner/scheduler";

// Feature: haunted-chronicle, Property 22: Test scheduler model
// For all generated interleavings of file-change and run-completion events driven by plain nowMs
// values, no two runs run at once, at most one follow-up is pending, a run starts 2 seconds after
// the last qualifying change (or when the previous run ends, if later), and changes inside
// .haunted never schedule a run.
// **Validates: Requirements 22.2, 22.4, 22.6, 22.7**

type Op =
  | { op: "change"; path: string; dt: number }
  | { op: "complete"; dt: number };

const pathArb = fc.constantFrom(
  "src/a.ts",
  "tests/a.test.ts",
  "README.md",
  ".haunted/test-results.json",
  ".haunted/server.json",
  "sub/.haunted/x.json",
);
const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ op: fc.constant("change" as const), path: pathArb, dt: fc.integer({ min: 0, max: 5000 }) }),
  fc.record({ op: fc.constant("complete" as const), dt: fc.integer({ min: 0, max: 5000 }) }),
);

const qualifies = (p: string) => !p.split("/").includes(".haunted");

describe("P22 test scheduler model", () => {
  it("matches the debounce / single-run / single-follow-up model", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), fc.boolean(), (ops, withStartup) => {
        let state: SchedulerState = initialSchedulerState;
        let now = 0;
        let running = false; // independent model of "a run is in progress"
        let lastQualChange: number | null = null;
        let lastRunEnd = -Infinity;

        // Tick at exact due time when due <= target, so start times are exact.
        const advanceTo = (target: number) => {
          if (state.kind === "pendingRun" && state.dueAtMs <= target) {
            const due = state.dueAtMs;
            expect(running).toBe(false); // never start while running
            expect(due).toBeGreaterThanOrEqual(lastRunEnd);
            expect(lastQualChange).not.toBeNull();
            expect(due).toBeGreaterThanOrEqual((lastQualChange as number) + DEBOUNCE_MS);
            // Exactly 2 s after last change, unless the previous run ended later.
            expect(due).toBe(Math.max((lastQualChange as number) + DEBOUNCE_MS, lastRunEnd));
            const next = reduceScheduler(state, { type: "clock_tick" }, due);
            expect(next.kind).toBe("running");
            state = next;
            running = true;
          }
          // Ticks before the due time never start a run.
          const early = reduceScheduler(state, { type: "clock_tick" }, target);
          if (state.kind === "pendingRun" && target < state.dueAtMs) expect(early).toBe(state);
          now = target;
        };

        const change = (path: string | undefined) => {
          const before = state;
          state = reduceScheduler(state, { type: "file_changed", path }, now);
          if (path !== undefined && !qualifies(path)) {
            expect(state).toBe(before); // .haunted changes are ignored
          } else {
            lastQualChange = now;
          }
        };

        if (withStartup) {
          // Startup behaves like a change at t=0 (req 22.3).
          state = reduceScheduler(state, startupEvent, now);
          lastQualChange = now;
          expect(state).toEqual({ kind: "pendingRun", dueAtMs: DEBOUNCE_MS });
        }

        for (const o of ops) {
          advanceTo(now + o.dt);
          if (o.op === "change") {
            change(o.path);
          } else if (running) {
            state = reduceScheduler(state, { type: "run_completed" }, now);
            running = false;
            lastRunEnd = now;
          } else {
            // Completion with nothing running changes nothing.
            const before = state;
            expect(reduceScheduler(state, { type: "run_completed" }, now)).toEqual(before);
          }

          // Invariants: state kind agrees with the model; at most one follow-up by construction.
          if (running) {
            expect(["running", "runningWithFollowUp"]).toContain(state.kind);
          } else {
            expect(["idle", "pendingRun"]).toContain(state.kind);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it("a change during a run yields exactly one follow-up, no earlier than 2 s after it", () => {
    let s = reduceScheduler(initialSchedulerState, startupEvent, 0);
    s = reduceScheduler(s, { type: "clock_tick" }, 2000);
    expect(s.kind).toBe("running");
    s = reduceScheduler(s, { type: "file_changed", path: "a.ts" }, 2500);
    s = reduceScheduler(s, { type: "file_changed", path: "b.ts" }, 3000);
    s = reduceScheduler(s, { type: "run_completed" }, 3500);
    expect(s).toEqual({ kind: "pendingRun", dueAtMs: 5000 });
    s = reduceScheduler(s, { type: "run_completed" }, 3600);
    expect(s).toEqual({ kind: "pendingRun", dueAtMs: 5000 });
  });

  it("starts right away when the run ends after the debounce already elapsed", () => {
    let s = reduceScheduler(initialSchedulerState, startupEvent, 0);
    s = reduceScheduler(s, { type: "clock_tick" }, 2000);
    s = reduceScheduler(s, { type: "file_changed", path: "a.ts" }, 2100);
    s = reduceScheduler(s, { type: "run_completed" }, 9000);
    expect(s).toEqual({ kind: "pendingRun", dueAtMs: 9000 });
  });
});
