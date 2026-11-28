import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Snapshot } from "@core/types";
import { scanProject, watchProject } from "../../src/server/scanner/watch";

let dir: string;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("scanProject / watchProject", () => {
  it("assembles a snapshot and reads only test-results.json from .haunted", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-watch-"));
    await mkdir(join(dir, "src"));
    await mkdir(join(dir, ".haunted"));
    await writeFile(join(dir, "src/a.ts"), 'import "./b";\n');
    await writeFile(join(dir, "src/b.ts"), "export {};\n");
    await writeFile(join(dir, ".haunted/other.ts"), "export {};\n");
    const snap = await scanProject(dir);
    expect(snap.files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(snap.importEdges).toEqual([{ from: "src/a.ts", to: "src/b.ts" }]);
  });

  it("publishes an updated snapshot within 1 second of a change", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-watch-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const snaps: Snapshot[] = [];
    const w = await watchProject(dir, (s) => snaps.push(s));
    expect(snaps).toHaveLength(1);
    const t0 = Date.now();
    await writeFile(join(dir, "b.ts"), "export {};\n");
    while (snaps.length < 2 && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
    await w.close();
    expect(snaps).toHaveLength(2);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(snaps[1]!.files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
  });
});
