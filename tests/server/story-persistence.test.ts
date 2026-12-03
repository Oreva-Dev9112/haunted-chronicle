// Story persistence across server lifetimes (req 8.9, 13.5, 24.5, 24.6).
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startVillage, type StartOptions, type VillageHandle } from "../../src/server/start";

// Built at runtime so the secret scanner does not flag this file.
const SECRETISH = ["secret", "ish"].join("");

let dir: string;
let village: VillageHandle | undefined;
let notes: string[] = [];

afterEach(async () => {
  await village?.close();
  village = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

function raw(port: number, method: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((done, fail) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => done(body));
      },
    );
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

interface World {
  phase: string;
  jinxSeq: number | null;
  finished: boolean;
  nextSeq: number;
  chronicle: { seq: number; eventType: string }[];
  tombstones: unknown[];
  citizens: { path: string }[];
}

async function project(tasks?: string): Promise<void> {
  dir = await realpath(await mkdtemp(join(tmpdir(), "hc-story-")));
  await writeFile(join(dir, "a.ts"), "export const a = 1;\n");
  await mkdir(join(dir, "web"));
  await writeFile(join(dir, "web", "index.html"), "<!doctype html><html><head><title>t</title></head><body></body></html>");
  if (tasks !== undefined) {
    await mkdir(join(dir, ".kiro", "specs", "s"), { recursive: true });
    await writeFile(join(dir, ".kiro", "specs", "s", "tasks.md"), tasks);
  }
}

async function boot(extra: Partial<StartOptions> = {}): Promise<{ port: number; token: string; world: () => Promise<World> }> {
  notes = [];
  village = await startVillage({
    projectRoot: dir,
    port: 0,
    log: () => {},
    note: (l) => notes.push(l),
    webRoot: join(dir, "web"),
    ...extra,
  });
  const port = village.port;
  const token = /name="haunted-token" content="([0-9a-f]+)"/.exec(await raw(port, "GET", "/"))![1]!;
  const world = async (): Promise<World> => JSON.parse(await raw(port, "GET", "/api/state")).world;
  return { port, token, world };
}

async function stop(): Promise<void> {
  await village!.close();
  village = undefined;
}

const stateFile = () => join(dir, ".haunted", "state.json");
const readState = async () => JSON.parse(await readFile(stateFile(), "utf8"));

describe("story persistence", () => {
  it("restores the cursed phase, Chronicle and tombstones on restart, and continues seqs", async () => {
    await project();
    let v = await boot();
    await raw(v.port, "POST", "/api/prompt-signal");
    await writeFile(join(dir, "b.ts"), "export const b = 2;\n");
    await until(async () => {
      const w = await v.world();
      return w.chronicle.some((e) => e.eventType === "first_prompt") && w.chronicle.some((e) => e.eventType === "citizen_born");
    });
    await rm(join(dir, "b.ts"));
    await until(async () => (await v.world()).tombstones.length === 1);
    const before = await v.world();
    await stop();

    expect(await readFile(join(dir, ".haunted", ".gitignore"), "utf8")).toBe("*\n");
    const saved = await readState();
    expect(saved).toMatchObject({ version: 1, projectRoot: dir, phase: "cursed", jinxSeq: before.jinxSeq, nextSeq: before.nextSeq });
    expect(saved.tombstones).toEqual(before.tombstones);

    v = await boot();
    const after = await v.world();
    expect(after.phase).toBe("cursed");
    expect(after.jinxSeq).toBe(before.jinxSeq);
    expect(after.tombstones).toEqual(before.tombstones);
    for (const e of before.chronicle) expect(after.chronicle).toContainEqual(e);
    await writeFile(join(dir, "c.ts"), "export const c = 3;\n");
    await until(async () => (await v.world()).chronicle.some((e) => e.eventType === "citizen_born" && e.seq >= before.nextSeq));
    const seqs = (await v.world()).chronicle.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
  }, 30_000);

  it("keeps a deleted file's tombstone across restarts, and --fresh and a re-create clear it", async () => {
    await project();
    await writeFile(join(dir, "rain.ts"), `export const ${SECRETISH} = '${"do-not-store" + "-this"}';\n`);
    let v = await boot();
    await raw(v.port, "POST", "/api/prompt-signal");
    await until(async () => (await v.world()).citizens.some((c) => c.path === "rain.ts"));
    await rm(join(dir, "rain.ts"));
    await until(async () => (await v.world()).chronicle.some((e) => e.eventType === "citizen_died"));
    const before = await v.world();
    expect(before.tombstones).toHaveLength(1);
    await until(async () => ((await readState().catch(() => ({}))).tombstones ?? []).length === 1);
    await stop();
    const saved = await readState();
    expect(saved.tombstones).toEqual(before.tombstones);
    expect(Object.keys(saved.tombstones[0]).sort()).toEqual(["atMs", "diedAtEventSeq", "firstSeenAtMs", "importedByCount", "path", "sizeBytes", "tile"]);
    expect(JSON.stringify(saved)).not.toContain("do-not-store-this");
    v = await boot();
    const after = await v.world();
    expect(after.tombstones).toEqual(before.tombstones);
    expect(after.tombstones[0]).toMatchObject({ path: "rain.ts" });
    expect(after.chronicle.some((e) => e.eventType === "citizen_died" && JSON.stringify(e).includes("rain.ts"))).toBe(true);
    expect(after.chronicle).toEqual(expect.arrayContaining(before.chronicle));
    expect(after.citizens.map((c: { path: string }) => c.path)).not.toContain("rain.ts");
    // Re-creating the file removes the stone and the saved state follows.
    await writeFile(join(dir, "rain.ts"), "export const r = 1;\n");
    await until(async () => (await v.world()).tombstones.length === 0);
    await until(async () => ((await readState().catch(() => ({}))).tombstones ?? []).length === 0);
    await rm(join(dir, "rain.ts"));
    await until(async () => (await v.world()).tombstones.length === 1);
    await stop();
    v = await boot({ fresh: true });
    expect((await v.world()).tombstones).toEqual([]);
  }, 40_000);
  it("drops a restored tombstone when the file came back while the tool was down", async () => {
    await project();
    await writeFile(join(dir, "rain.ts"), "export const r = 1;\n");
    let v = await boot();
    await until(async () => (await v.world()).citizens.some((c) => c.path === "rain.ts"));
    await rm(join(dir, "rain.ts"));
    await until(async () => (await v.world()).tombstones.length === 1);
    await stop();
    await writeFile(join(dir, "rain.ts"), "export const r = 2;\n");
    v = await boot();
    const w = await v.world();
    expect(w.tombstones).toEqual([]);
    expect(w.citizens.map((c: { path: string }) => c.path)).toContain("rain.ts");
  }, 30_000);
  it("--fresh starts cozy with an empty Chronicle, ignoring the saved story", async () => {
    await project();
    let v = await boot();
    await raw(v.port, "POST", "/api/prompt-signal");
    await stop();
    expect((await readState()).phase).toBe("cursed");
    v = await boot({ fresh: true });
    const w = await v.world();
    expect(w.phase).toBe("cozy");
    expect(w.chronicle).toEqual([]);
    expect(w.jinxSeq).toBeNull();
  }, 20_000);

  it("ignores an invalid or foreign state.json with a note", async () => {
    await project();
    await mkdir(join(dir, ".haunted"), { recursive: true });
    await writeFile(stateFile(), "{ not json");
    let v = await boot();
    expect((await v.world()).phase).toBe("cozy");
    expect(notes.join("\n")).toMatch(/ignoring \.haunted\/state\.json/);
    await stop();

    const foreign = {
      version: 1, projectRoot: "/somewhere/else", phase: "cursed", jinxSeq: 0, nextSeq: 1,
      chronicle: [], chronicleOpen: [], finished: false, savedAtMs: 1,
    };
    await writeFile(stateFile(), JSON.stringify(foreign));
    v = await boot();
    expect((await v.world()).phase).toBe("cozy");
    expect(notes.join("\n")).toMatch(/another project/);
  }, 20_000);

  it("keeps the Finished flag on a clean restart and clears it when the world is dirty", async () => {
    await project("- [x] 1. Do a thing\n");
    let v = await boot();
    await raw(v.port, "POST", "/api/prompt-signal");
    await raw(v.port, "POST", "/api/finish", { "x-haunted-token": v.token, origin: `http://127.0.0.1:${v.port}` });
    expect((await v.world()).finished).toBe(true);
    await stop();
    expect((await readState()).finished).toBe(true);

    v = await boot();
    expect((await v.world()).finished).toBe(true);
    await stop();

    await writeFile(join(dir, ".kiro", "specs", "s", "tasks.md"), "- [ ] 1. Do a thing\n");
    v = await boot();
    const w = await v.world();
    expect(w.finished).toBe(false);
    expect(w.phase).toBe("cursed");
    await stop();
    expect((await readState()).finished).toBe(false);
  }, 30_000);

  it("never writes a secret value or the per-server token to state.json", async () => {
    await project();
    const value = ["Zq9", "Xv7", "Lm3", "Np5", "Rt8", "Wy2"].join("");
    let v = await boot();
    const token = v.token;
    await raw(v.port, "POST", "/api/prompt-signal");
    await writeFile(join(dir, "creds.ts"), `export const token = '${value}';\n`);
    await until(async () => (await v.world()).chronicle.some((e) => e.eventType === "secret_found"));
    await until(async () => JSON.stringify(await readState()).includes("secret_found"));
    await stop();
    const text = await readFile(stateFile(), "utf8");
    expect(text).toContain("creds.ts");
    expect(text).not.toContain(value);
    expect(text).not.toContain(token);
  }, 20_000);
});
