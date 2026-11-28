import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readTestResults } from "../../src/server/scanner/test-results";

describe("readTestResults", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "hc-tr-"));
    await mkdir(join(root, ".haunted"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const write = (s: string) => writeFile(join(root, ".haunted", "test-results.json"), s);

  it("reads failures with stack frames and drops unknown test files", async () => {
    const report = {
      testResults: [
        {
          name: join(root, "tests/a.test.ts"),
          status: "failed",
          assertionResults: [
            { status: "passed", failureMessages: [] },
            {
              status: "failed",
              failureMessages: [
                `AssertionError: expected 1 to be 2\n    at Object.<anonymous> (${join(root, "src/a.ts")}:12:5)\n    at ${join(root, "tests/a.test.ts")}:3:1\n    at x (/other/node_modules/y.js:1:1)`,
              ],
            },
          ],
        },
        { name: join(root, "tests/ghost.test.ts"), status: "failed", assertionResults: [{ status: "failed", failureMessages: ["boom"] }] },
      ],
    };
    await write(JSON.stringify(report));
    const res = await readTestResults(root, ["tests/a.test.ts", "src/a.ts"]);
    expect(res).toEqual([
      {
        testFile: "tests/a.test.ts",
        message: "AssertionError: expected 1 to be 2",
        stackFrames: [
          { path: "src/a.ts", line: 12 },
          { path: "tests/a.test.ts", line: 3 },
          { path: "/other/node_modules/y.js", line: 1 },
        ],
      },
    ]);
  });

  it("treats missing or invalid JSON as no results", async () => {
    expect(await readTestResults(root, ["a"])).toEqual([]);
    await write("{not json");
    expect(await readTestResults(root, ["a"])).toEqual([]);
    await write("[1,2]");
    expect(await readTestResults(root, ["a"])).toEqual([]);
  });
});
