// Smoke test for the e2e harness (task 23.1). The main loop is covered by main-loop.test.ts (23.2).
// **Validates: Requirements 1.1, 22.1**
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { E2E_TIMEOUT_MS, startHarness, type Harness } from "./harness";

let h: Harness | undefined;

beforeAll(async () => {
  h = await startHarness();
}, E2E_TIMEOUT_MS);

afterAll(async () => {
  await h?.cleanup();
}, E2E_TIMEOUT_MS);

test(
  "starts the built CLI on a temp fixture, runs its Vitest suite, and answers MCP calls",
  async () => {
    const harness = h!;
    const state = await harness.waitForState((s) => s.snapshot.files.some((f) => f.path === "src/app/calc.ts"));
    expect(state.snapshot.importEdges).toContainEqual(expect.objectContaining({ from: "src/app/calc.ts", to: "src/lib/math.ts" }));
    expect(state.snapshot.tasks.filter((t) => !t.done && !t.optional).length).toBe(3);
    expect(state.world.phase).toBe("cozy");

    // Vitest was detected and run in the fixture (req 22.1); the report lands in the fixture's .haunted.
    const deadline = Date.now() + 30_000;
    while (!existsSync(join(harness.root, ".haunted/test-results.json")) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    const report = JSON.parse(await harness.readFixture(".haunted/test-results.json")) as { numPassedTests: number };
    expect(report.numPassedTests).toBe(2);
    expect((await harness.getState()).snapshot.testFailures).toEqual([]);

    const status = await harness.callMcp("world_status");
    expect(status.isError).toBe(false);
    expect(status.text.length).toBeGreaterThan(0);

    expect((await harness.readToken()).length).toBeGreaterThan(0);
  },
  E2E_TIMEOUT_MS,
);
