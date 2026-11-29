import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Snapshot } from "@core/types";
import { scanProject, watchProject } from "../../src/server/scanner/watch";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "hc-scanner-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function put(rel: string, content: string): Promise<void> {
  const abs = join(dir, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

describe("Scanner end to end", () => {
  it("honors .gitignore, .git, node_modules and .haunted (Req 2.2, 2.3)", async () => {
    await put(".gitignore", "dist/\n*.log\n");
    await put("src/a.ts", "export {};\n");
    await put("dist/out.js", "x\n");
    await put("debug.log", "x\n");
    await put("node_modules/pkg/index.js", "x\n");
    await put(".git/config", "x\n");
    await put(".haunted/notes.ts", "export {};\n");
    await put(".haunted/test-results.json", "{}");
    const snap = await scanProject(dir);
    expect(snap.files.map((f) => f.path)).toEqual([".gitignore", "src/a.ts"]);
    expect(snap.omittedFileCount).toBe(0);
  });

  it("caps at 300 files and reports the omitted count (Req 2.5)", async () => {
    for (let i = 0; i < 305; i++) {
      await writeFile(join(dir, `f${String(i).padStart(3, "0")}.txt`), "x\n");
    }
    const snap = await scanProject(dir);
    expect(snap.files).toHaveLength(300);
    expect(snap.omittedFileCount).toBe(5);
    expect(snap.files[0]!.path).toBe("f000.txt");
  });

  it("keeps scanning when a file cannot be parsed (Req 2.7)", async () => {
    await put("bad.ts", "import { from 'oops\n\u0000\u0001 ((( ");
    await put("good.ts", 'import "./dep";\n');
    await put("dep.ts", "export {};\n");
    const snap = await scanProject(dir);
    expect(snap.files.map((f) => f.path)).toEqual(["bad.ts", "dep.ts", "good.ts"]);
    expect(snap.importEdges).toContainEqual({ from: "good.ts", to: "dep.ts" });
    expect(snap.importEdges.some((e) => e.from === "bad.ts")).toBe(false);
  });

  it("extracts tasks from every .kiro/specs/*/tasks.md (Req 3.4)", async () => {
    await put(".kiro/specs/beta/tasks.md", "- [ ] 1. Do b\n");
    await put(".kiro/specs/alpha/tasks.md", "# T\n- [x] 1. Done a\n  - [ ] 1.1 Sub a\n");
    await put(".kiro/specs/empty/requirements.md", "no tasks here\n");
    const snap = await scanProject(dir);
    expect(snap.tasks).toEqual([
      { specName: "alpha", line: 2, text: "1. Done a", done: true, optional: false },
      { specName: "alpha", line: 3, text: "1.1 Sub a", done: false, optional: false },
      { specName: "beta", line: 1, text: "1. Do b", done: false, optional: false },
    ]);
  });

  it("reads failures from .haunted/test-results.json and ignores bad reports (Req 9.1, 10.15, 10.16)", async () => {
    await put("src/a.ts", "export {};\n");
    await put("src/a.test.ts", "export {};\n");
    const report = {
      testResults: [
        {
          name: join(dir, "src/a.test.ts"),
          assertionResults: [
            {
              status: "failed",
              failureMessages: [`AssertionError: nope\n    at Object.<anonymous> (${join(dir, "src/a.ts")}:7:3)`],
            },
            { status: "passed", failureMessages: [] },
          ],
        },
        { name: join(dir, "src/unknown.test.ts"), assertionResults: [{ status: "failed", failureMessages: ["x"] }] },
      ],
    };
    await put(".haunted/test-results.json", JSON.stringify(report));
    let snap = await scanProject(dir);
    expect(snap.testFailures).toEqual([
      {
        testFile: "src/a.test.ts",
        message: "AssertionError: nope",
        stackFrames: [{ path: "src/a.ts", line: 7 }],
      },
    ]);

    await put(".haunted/test-results.json", "{ not json");
    snap = await scanProject(dir);
    expect(snap.testFailures).toEqual([]);

    await rm(join(dir, ".haunted"), { recursive: true });
    snap = await scanProject(dir);
    expect(snap.testFailures).toEqual([]);
  });

  it("publishes an updated snapshot within 1 second of a change, including a test report (Req 2.2)", async () => {
    await put("a.test.ts", "export {};\n");
    const snaps: Snapshot[] = [];
    const w = await watchProject(dir, (s) => snaps.push(s));
    expect(snaps).toHaveLength(1);
    const t0 = Date.now();
    await put(
      ".haunted/test-results.json",
      JSON.stringify({
        testResults: [{ name: join(dir, "a.test.ts"), assertionResults: [{ status: "failed", failureMessages: ["boom"] }] }],
      }),
    );
    while (snaps.length < 2 && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
    const elapsed = Date.now() - t0;
    await w.close();
    expect(snaps).toHaveLength(2);
    expect(elapsed).toBeLessThan(1000);
    expect(snaps[1]!.testFailures.map((f) => f.message)).toEqual(["boom"]);
  });
});
