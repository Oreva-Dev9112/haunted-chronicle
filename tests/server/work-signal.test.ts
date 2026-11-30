// The first change to a tracked file after start curses the village (req 8.1, 8.4, 8.7, 8.9).
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startVillage, type VillageHandle } from "../../src/server/start";

let dir: string;
let village: VillageHandle | undefined;

afterEach(async () => {
  await village?.close();
  village = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

interface World {
  phase: string;
  jinxSeq: number | null;
  chronicle: { eventType: string; text: string; evidence: { path: string } }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function boot(): Promise<() => Promise<World>> {
  village = await startVillage({ projectRoot: dir, port: 0, log: () => {}, note: () => {} });
  const url = village.url;
  return async () => ((await (await fetch(url + "api/state")).json()) as { world: World }).world;
}

async function until(check: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error("condition not reached");
}

describe("curse on the first sign of work", () => {
  it("ignores startup, the Tool's outputs and ignored paths; a tracked edit curses once; a restart stays cursed", async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "hc-work-")));
    await writeFile(join(dir, ".gitignore"), "ignored.txt\ndist/\n");
    await writeFile(join(dir, "ignored.txt"), "x\n");
    await writeFile(join(dir, "a.ts"), "export const a = 1;\n");
    let world = await boot();

    // Startup scan, a test report and other Tool outputs, and ignored paths do not count.
    await mkdir(join(dir, ".haunted"), { recursive: true });
    await writeFile(join(dir, ".haunted", "test-results.json"), JSON.stringify({ testResults: [] }));
    await writeFile(join(dir, ".haunted", "x"), "x\n");
    await writeFile(join(dir, "ignored.txt"), "y\n");
    await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "dist", "cli.js"), "//\n");
    await sleep(1200);
    expect((await world()).phase).toBe("cozy");

    // A content edit to a tracked file (the Snapshot itself does not change) curses the village.
    await writeFile(join(dir, "a.ts"), "export const a = 2;\n");
    await until(async () => (await world()).chronicle.some((e) => e.eventType === "first_prompt"));
    const cursed = await world();
    expect(cursed.phase).toBe("cursed");
    expect(cursed.chronicle.find((e) => e.eventType === "first_prompt")).toMatchObject({
      text: expect.stringMatching(/^You touched a\.ts,/),
      evidence: { path: "a.ts" },
    });

    // Later changes and a prompt change nothing.
    await writeFile(join(dir, "a.ts"), "export const a = 3;\n");
    await fetch(village!.url + "api/prompt-signal", { method: "POST" });
    await sleep(800);
    const later = await world();
    expect(later.jinxSeq).toBe(cursed.jinxSeq);
    expect(later.chronicle.filter((e) => e.eventType === "first_prompt")).toHaveLength(1);

    // With the saved story, the project opens cursed straight away.
    await village!.close();
    village = undefined;
    world = await boot();
    const reopened = await world();
    expect(reopened.phase).toBe("cursed");
    expect(reopened.jinxSeq).toBe(cursed.jinxSeq);
  }, 30_000);
});
