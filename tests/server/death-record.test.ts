// Death facts recorded by the server (task 23.25): size, first-seen time and importer count reach the tombstone,
// are saved, and survive a restart.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileFacts } from "../../src/server/file-facts";
import { startVillage, type VillageHandle } from "../../src/server/start";
import type { Snapshot } from "../../src/core/types";

let dir: string;
let village: VillageHandle | undefined;
afterEach(async () => {
  await village?.close();
  village = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

function get(port: number, path: string): Promise<string> {
  return new Promise((done, fail) => {
    const req = httpRequest({ host: "127.0.0.1", port, method: "GET", path, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => done(body));
    });
    req.on("error", fail);
    req.end();
  });
}
async function until(check: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not reached");
}
const snap = (paths: string[], edges: [string, string][] = []): Snapshot => ({
  projectName: "p",
  files: paths.map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: edges.map(([from, to]) => ({ from, to })),
  tasks: [],
  testFailures: [],
  secretFindings: [],
});

describe("FileFacts", () => {
  it("uses the earlier of birth and now on the first scan, now afterwards, and keeps a known time", () => {
    const f = new FileFacts();
    const s = snap(["a.ts", "b.ts"]);
    expect(f.observe(s, new Map([["a.ts", { sizeBytes: 10, birthtimeMs: 100 }], ["b.ts", { sizeBytes: 5, birthtimeMs: 0 }]]), 1000, true)).toBe(true);
    expect(f.firstSeenRecord()).toEqual({ "a.ts": 100, "b.ts": 1000 });
    const s2 = snap(["a.ts", "b.ts", "c.ts"]);
    expect(f.observe(s2, new Map([["a.ts", { sizeBytes: 11, birthtimeMs: 900 }], ["c.ts", { sizeBytes: 1, birthtimeMs: 50 }]]), 2000, false)).toBe(true);
    expect(f.firstSeenRecord()).toEqual({ "a.ts": 100, "b.ts": 1000, "c.ts": 2000 }); // a file born in the session is first seen now
    expect(f.observe(s2, new Map(), 3000, false)).toBe(false);
  });

  it("reports the facts of the files that went, with distinct importers from the previous snapshot", () => {
    const f = new FileFacts({ "gone.ts": 7 });
    const prev = snap(["a.ts", "b.ts", "gone.ts"], [["a.ts", "gone.ts"], ["a.ts", "gone.ts"], ["b.ts", "gone.ts"], ["gone.ts", "a.ts"]]);
    f.observe(prev, new Map([["gone.ts", { sizeBytes: 340, birthtimeMs: 0 }]]), 50, true);
    const next = snap(["a.ts", "b.ts"]);
    expect(f.deathFacts(prev, next)).toEqual({ "gone.ts": { importedByCount: 2, firstSeenAtMs: 7, sizeBytes: 340 } });
    expect(f.deathFacts(null, next)).toEqual({});
    expect(f.prune(next)).toBe(true);
    expect(f.firstSeenRecord()).toEqual({ "a.ts": 50, "b.ts": 50 });
  });
});

describe("a file dies in a running village", () => {
  it("saves size, importer count and first-seen time with the tombstone, across two lifetimes", async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "hc-death-")));
    await mkdir(join(dir, "web"));
    await writeFile(join(dir, "web", "index.html"), "<!doctype html><html><head></head><body></body></html>");
    const body = "export const rain = 'x';\n" + "// padding\n".repeat(20);
    await writeFile(join(dir, "rain.ts"), body);
    await writeFile(join(dir, "a.ts"), "import { rain } from './rain';\nexport const a = rain;\n");
    await writeFile(join(dir, "b.ts"), "import { rain } from './rain';\nexport const b = rain;\n");
    const boot = async () => {
      village = await startVillage({ projectRoot: dir, port: 0, log: () => {}, note: () => {}, webRoot: join(dir, "web") });
      const port = village.port;
      return () => get(port, "/api/state").then((t) => JSON.parse(t).world as { tombstones: Record<string, number | string>[]; citizens: { path: string }[] });
    };
    const world = await boot();
    const t0 = Date.now();
    await until(async () => (await world()).citizens.length === 4);
    await new Promise((r) => setTimeout(r, 60));
    await rm(join(dir, "rain.ts"));
    await until(async () => (await world()).tombstones.length === 1);
    const tomb = (await world()).tombstones[0]!;
    expect(tomb).toMatchObject({ path: "rain.ts", sizeBytes: Buffer.byteLength(body), importedByCount: 2 });
    expect(tomb.firstSeenAtMs as number).toBeLessThanOrEqual(tomb.atMs as number);
    expect(tomb.firstSeenAtMs as number).toBeLessThanOrEqual(t0 + 1000);
    expect(tomb.atMs as number).toBeGreaterThan(tomb.firstSeenAtMs as number);

    await until(async () => (await readFile(join(dir, ".haunted", "state.json"), "utf8").catch(() => "")).includes("sizeBytes"));
    await village!.close();
    village = undefined;
    const saved = JSON.parse(await readFile(join(dir, ".haunted", "state.json"), "utf8"));
    expect(saved.tombstones[0]).toEqual(tomb);
    expect(Object.keys(saved.fileFirstSeen).sort()).toEqual(["a.ts", "b.ts", "web/index.html"]); // the dead file is not kept

    const world2 = await boot();
    await until(async () => (await world2()).citizens.length === 3);
    expect((await world2()).tombstones).toEqual([tomb]);
  }, 40_000);
});
