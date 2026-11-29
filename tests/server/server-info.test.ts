// Feature: haunted-chronicle, server discovery and one-server protocol (task 14.2)
// Validates: Requirements 1.6, 23.1, 23.2, 23.3, 23.4, 23.8
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  APP_ID,
  claimServerInfo,
  inspectServerInfo,
  ServerStartingTimeoutError,
  type ServerInfo,
  type ServerInfoDeps,
} from "../../src/server/server-info";
import { startVillage, type VillageHandle } from "../../src/server/start";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "hc-info-")));
  file = join(dir, ".haunted", "server.json");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = async (): Promise<ServerInfo> => JSON.parse(await readFile(file, "utf8"));
const put = async (info: Partial<ServerInfo>): Promise<void> => {
  await mkdir(join(dir, ".haunted"), { recursive: true });
  await writeFile(file, JSON.stringify({ app: APP_ID, projectRoot: dir, startedAt: Date.now(), ...info }));
};

/** Fake process table and ping: `alive` pids exist, `servers` maps port -> projectRoot. */
function fakeDeps(opts: { pid?: number; alive?: number[]; servers?: Record<number, string> } = {}): Partial<ServerInfoDeps> {
  const alive = new Set(opts.alive ?? []);
  const servers = opts.servers ?? {};
  return {
    pid: opts.pid ?? 1000,
    isProcessAlive: (pid) => alive.has(pid),
    ping: async (port) => (servers[port] ? { app: APP_ID, projectRoot: servers[port]!, pid: 1 } : null),
    sleep: async () => {},
  };
}

describe("claimServerInfo", () => {
  it("creates server.json with port null, publishes the port, and removes it on release", async () => {
    const result = await claimServerInfo(dir, { deps: fakeDeps({ pid: 42 }) });
    expect(result.kind).toBe("claimed");
    if (result.kind !== "claimed") return;
    expect(await read()).toMatchObject({ app: APP_ID, pid: 42, port: null, projectRoot: dir });
    await result.claim.publishPort(5555);
    expect(await read()).toMatchObject({ pid: 42, port: 5555 });
    expect(Object.keys(await read()).sort()).toEqual(["app", "pid", "port", "projectRoot", "startedAt"]);
    await result.claim.release();
    expect(existsSync(file)).toBe(false);
  });

  it("does not remove or overwrite a file that now belongs to another server", async () => {
    const result = await claimServerInfo(dir, { deps: fakeDeps({ pid: 42 }) });
    if (result.kind !== "claimed") throw new Error("expected claim");
    await put({ pid: 77, port: 6000 });
    await expect(result.claim.publishPort(5555)).rejects.toThrow(/no longer belongs/);
    await result.claim.release();
    expect(await read()).toMatchObject({ pid: 77, port: 6000 });
  });

  it("returns the live server instead of claiming (pid alive and ping matches this project)", async () => {
    await put({ pid: 7, port: 4321 });
    const result = await claimServerInfo(dir, { deps: fakeDeps({ alive: [7], servers: { 4321: dir } }) });
    expect(result).toMatchObject({ kind: "live", url: "http://127.0.0.1:4321/", info: { pid: 7, port: 4321 } });
    expect(await read()).toMatchObject({ pid: 7, port: 4321 });
  });

  it.each([
    ["dead pid", { pid: 7, port: 4321 }, fakeDeps({ pid: 9, servers: { 4321: "x" } })],
    ["no ping answer", { pid: 7, port: 4321 }, fakeDeps({ pid: 9, alive: [7] })],
    ["ping from another project", { pid: 7, port: 4321 }, fakeDeps({ pid: 9, alive: [7], servers: { 4321: "/elsewhere" } })],
    ["another projectRoot in the file", { pid: 7, port: null, projectRoot: "/elsewhere" }, fakeDeps({ pid: 9, alive: [7] })],
  ] as const)("replaces a stale file (%s)", async (_name, info, deps) => {
    await put(info);
    const result = await claimServerInfo(dir, { deps });
    expect(result.kind).toBe("claimed");
    expect(await read()).toMatchObject({ pid: 9, port: null, projectRoot: dir });
  });

  it("replaces an unparsable file once it is older than the grace period", async () => {
    await mkdir(join(dir, ".haunted"), { recursive: true });
    await writeFile(file, "{not json");
    const deps = { ...fakeDeps({ pid: 9 }), now: () => Date.now() + 5_000 };
    expect((await claimServerInfo(dir, { deps })).kind).toBe("claimed");
  });

  it("waits for a starting server (port null, pid alive) and then attaches to it", async () => {
    await put({ pid: 7, port: null });
    const servers: Record<number, string> = {};
    const deps: Partial<ServerInfoDeps> = {
      ...fakeDeps({ pid: 9, alive: [7], servers }),
      sleep: async () => {
        // The winner binds and publishes while the loser polls.
        await put({ ...(await read()), port: 4400 });
        servers[4400] = dir;
      },
    };
    const result = await claimServerInfo(dir, { deps });
    expect(result).toMatchObject({ kind: "live", url: "http://127.0.0.1:4400/" });
  });

  it("gives up with a clear error when a starting server never publishes a port", async () => {
    await put({ pid: 7, port: null });
    let t = Date.now();
    const deps = { ...fakeDeps({ pid: 9, alive: [7] }), now: () => t, sleep: async (ms: number) => void (t += ms) };
    await expect(claimServerInfo(dir, { deps, waitMs: 1_000 })).rejects.toBeInstanceOf(ServerStartingTimeoutError);
    expect(await read()).toMatchObject({ pid: 7, port: null });
  });

  it("lets exactly one of several simultaneous starters win the exclusive create", async () => {
    const servers: Record<number, string> = {};
    const alive = [1, 2, 3, 4, 5];
    const starters = alive.map((pid) =>
      claimServerInfo(dir, {
        deps: { ...fakeDeps({ pid, alive, servers }), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
        pollMs: 5,
      }).then(async (r) => {
        if (r.kind === "claimed") {
          await r.claim.publishPort(4500);
          servers[4500] = dir;
        }
        return r;
      }),
    );
    const results = await Promise.all(starters);
    expect(results.filter((r) => r.kind === "claimed")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "live")).toHaveLength(4);
  });
});

describe("inspectServerInfo", () => {
  it("reports missing when there is no server.json", async () => {
    expect(await inspectServerInfo(dir, fakeDeps())).toEqual({ status: "missing" });
  });
});

describe("startVillage one-server protocol (real ping)", () => {
  const handles: VillageHandle[] = [];
  afterEach(async () => {
    for (const h of handles.splice(0)) await h.close();
  });

  it("reuses the live server, then removes server.json on clean close", async () => {
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const lines: string[] = [];
    const first = await startVillage({ projectRoot: dir, port: 0, log: () => {} });
    handles.push(first);
    expect(first.kind).toBe("started");
    expect(await read()).toMatchObject({ pid: process.pid, port: first.port, projectRoot: dir });

    const ping = await fetch(first.url + "__haunted_ping").then((r) => r.json());
    expect(ping).toEqual({ app: APP_ID, projectRoot: dir, pid: process.pid });

    const second = await startVillage({ projectRoot: dir, port: 0, log: (l) => lines.push(l) });
    handles.push(second);
    expect(second).toMatchObject({ kind: "existing", url: first.url, port: first.port });
    expect(lines.join("\n")).toContain(first.url);

    await first.close();
    expect(existsSync(file)).toBe(false);
  });

  it("releases server.json when the strict port is busy", async () => {
    const { createServer } = await import("node:net");
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
    const busy = (blocker.address() as { port: number }).port;
    try {
      await expect(startVillage({ projectRoot: dir, port: busy, strictPort: true, log: () => {} })).rejects.toMatchObject({
        code: "EADDRINUSE",
      });
      expect(existsSync(file)).toBe(false);
    } finally {
      blocker.close();
    }
  });
});
