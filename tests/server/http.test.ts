import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseStateResponse } from "../../src/core/api";
import { startVillage, type VillageHandle } from "../../src/server/start";

let dir: string;
let village: VillageHandle | undefined;
afterEach(async () => {
  await village?.close();
  village = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function firstWorld(url: string): Promise<{ projectName: string; world: { phase: string } }> {
  const res = await fetch(url + "api/events");
  const reader = res.body!.getReader();
  let text = "";
  const decoder = new TextDecoder();
  while (!text.includes("\n\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  await reader.cancel();
  expect(text.startsWith("event: world\n")).toBe(true);
  return JSON.parse(text.split("data: ")[1]!.trim());
}

/** Raw request so the Host header can be set freely or left out. */
function statusFor(port: number, path: string, host: string | undefined): Promise<number> {
  return new Promise<number>((done, fail) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, setHost: false, headers: host === undefined ? {} : { host } },
      (res) => {
        res.destroy();
        done(res.statusCode ?? 0);
      },
    );
    req.on("error", fail);
    req.end();
  });
}

const FAKE_TOKEN = ["abcdefghijklmnop", "0123456789"].join("");

describe("village server", () => {
  it("streams world first and flips phase once on prompt signal", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    village = await startVillage({ projectRoot: dir, port: 0, log: () => {} });

    const first = await firstWorld(village.url);
    expect(first.world.phase).toBe("cozy");
    expect(first.projectName.length).toBeGreaterThan(0);

    const post = () => fetch(village!.url + "api/prompt-signal", { method: "POST" }).then((r) => r.json());
    expect(await post()).toEqual({ phase: "cursed" });
    expect(await post()).toEqual({ phase: "cursed" });

    const after = await firstWorld(village.url);
    expect(after.world.phase).toBe("cursed");
    expect((after.world as unknown as { jinxSeq: number }).jinxSeq).toBe(0);
  });

  it("streams a Chronicle entry once the tick closes a quiet group", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    village = await startVillage({ projectRoot: dir, port: 0, log: () => {} });

    const res = await fetch(village.url + "api/events");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    await fetch(village.url + "api/prompt-signal", { method: "POST" });

    type Msg = { world: { chronicle: { eventType: string; evidence: { path: string } }[]; chronicleOpen: unknown[] } };
    const worlds: Msg[] = [];
    let buf = "";
    while (!worlds.some((m) => m.world.chronicle.length > 0)) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value);
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (block.startsWith("event: world\n")) worlds.push(JSON.parse(block.split("data: ")[1]!));
      }
    }
    await reader.cancel();

    const last = worlds[worlds.length - 1]!.world;
    expect(last.chronicle).toHaveLength(1);
    expect(last.chronicle[0]!.eventType).toBe("first_prompt");
    expect(last.chronicle[0]!.evidence.path).toBe("a.ts");
    expect(last.chronicleOpen).toHaveLength(0);
    // Initial world, prompt signal (group open), group closed: no identical worlds from idle ticks.
    expect(worlds).toHaveLength(3);
  }, 10_000);

  it("uses the next free port when busy and rejects foreign Host headers", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
    const busy = (blocker.address() as { port: number }).port;
    try {
      village = await startVillage({ projectRoot: dir, port: busy, log: () => {} });
      expect(village.port).toBeGreaterThan(busy);
      const status = await new Promise<number>((done, fail) => {
        const req = httpRequest(
          { host: "127.0.0.1", port: village!.port, path: "/api/events", headers: { host: "evil.example" } },
          (res) => {
            res.resume();
            done(res.statusCode ?? 0);
          },
        );
        req.on("error", fail);
        req.end();
      });
      expect(status).toBe(403);
    } finally {
      blocker.close();
    }
  });

  it("rejects with EADDRINUSE on a busy port when strictPort is set", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
    const busy = (blocker.address() as { port: number }).port;
    try {
      await expect(
        startVillage({ projectRoot: dir, port: busy, strictPort: true, log: () => {} }),
      ).rejects.toMatchObject({ code: "EADDRINUSE" });
    } finally {
      blocker.close();
    }
  });

  it("serves GET /__haunted_ping with app, projectRoot, and pid", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    village = await startVillage({ projectRoot: dir, port: 0, log: () => {} });
    const body = await fetch(village.url + "__haunted_ping").then((r) => r.json());
    expect(body).toEqual({ app: "haunted-chronicle", projectRoot: expect.any(String), pid: process.pid });
  });

  it("serves GET /api/state with real problems that round-trip through parseStateResponse", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await mkdir(join(dir, "src"));
    await mkdir(join(dir, "tests"));
    await mkdir(join(dir, ".haunted"));
    await mkdir(join(dir, ".kiro/specs/demo"), { recursive: true });
    await writeFile(join(dir, ".gitignore"), ".haunted/\n");
    await writeFile(join(dir, "src/a.ts"), "export const a = 1;\nexport const b = () => a;\n");
    await writeFile(join(dir, "src/b.ts"), 'import { a } from "./a";\nexport const c = a;\n');
    await writeFile(join(dir, "src/config.ts"), `export const apiToken = "${FAKE_TOKEN}";\n`);
    await writeFile(join(dir, "tests/a.test.ts"), 'import { b } from "../src/a";\nb();\n');
    await writeFile(join(dir, ".kiro/specs/demo/tasks.md"), "- [ ] 1. Build src/a.ts\n");
    await writeFile(
      join(dir, ".haunted/test-results.json"),
      JSON.stringify({
        testResults: [
          {
            name: join(dir, "tests/a.test.ts"),
            assertionResults: [
              {
                status: "failed",
                failureMessages: [`AssertionError: boom\n    at ${join(dir, "src/a.ts")}:2:30\n    at ${join(dir, "tests/a.test.ts")}:2:1`],
              },
            ],
          },
        ],
      }),
    );
    village = await startVillage({ projectRoot: dir, port: 0, log: () => {} });
    const before = Date.now();
    const res = await fetch(village.url + "api/state");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    const text = await res.text();
    expect(text).not.toContain(FAKE_TOKEN);
    const parsed = parseStateResponse(text);
    if ("error" in parsed) throw new Error(parsed.error);
    const { snapshot, world, problems, serverTimeMs } = parsed.response;
    expect(parsed.response).toEqual(JSON.parse(text));
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["problems", "serverTimeMs", "snapshot", "world"]);
    expect(serverTimeMs).toBeGreaterThanOrEqual(before - 60_000);
    expect(world.phase).toBe("cozy");
    const paths = new Set(snapshot.files.map((f) => f.path));
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "sickness_source", path: "src/a.ts", line: 2 }),
        expect.objectContaining({ kind: "sick_by_import", path: "src/b.ts", line: null }),
        expect.objectContaining({ kind: "secret", path: "src/config.ts", line: 1 }),
        expect.objectContaining({ kind: "task", path: ".kiro/specs/demo/tasks.md", line: 1 }),
      ]),
    );
    for (const p of problems) expect(p.path === null || paths.has(p.path)).toBe(true);

    // The cursed phase does not change what is reported: the state is never concealed.
    await fetch(village.url + "api/prompt-signal", { method: "POST" });
    const after = parseStateResponse(await fetch(village.url + "api/state").then((r) => r.text()));
    if ("error" in after) throw new Error(after.error);
    expect(after.response.world.phase).toBe("cursed");
    expect(after.response.problems).toEqual(problems);
  });

  it("answers 403 on every route unless Host is 127.0.0.1:<port> or localhost:<port>", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const webRoot = join(dir, "web");
    await mkdir(webRoot);
    await writeFile(join(webRoot, "index.html"), "<!doctype html><title>v</title>");
    village = await startVillage({ projectRoot: dir, port: 0, webRoot, log: () => {} });
    const port = village.port;
    const routes = ["/", "/index.html", "/api/state", "/api/events", "/__haunted_ping", "/api/prompt-signal"];
    const bad = [undefined, "evil.example", `evil.example:${port}`, `127.0.0.1:${port + 1}`, `[::1]:${port}`, "127.0.0.1", "localhost"];
    for (const route of routes) {
      for (const host of bad) expect(await statusFor(port, route, host), `${route} ${host}`).toBe(403);
    }
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      expect(await statusFor(port, "/", host)).toBe(200);
      expect(await statusFor(port, "/api/state", host)).toBe(200);
      expect(await statusFor(port, "/__haunted_ping", host)).toBe(200);
      expect(await statusFor(port, "/api/events", host)).toBe(200);
    }
  });
});

describe("static sfx", () => {
  it("serves /audio/sfx/*.mp3 as audio/mpeg with the file bytes", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const webRoot = join(dir, "web");
    await mkdir(join(webRoot, "audio", "sfx"), { recursive: true });
    await writeFile(join(webRoot, "index.html"), "<!doctype html><title>v</title>");
    const bytes = Buffer.from([0xff, 0xfb, 0x90, 0x00, 4, 5, 6]);
    await writeFile(join(webRoot, "audio", "sfx", "zap-1.mp3"), bytes);
    village = await startVillage({ projectRoot: dir, port: 0, webRoot, log: () => {} });
    const res = await fetch(`http://127.0.0.1:${village.port}/audio/sfx/zap-1.mp3`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  });
});

describe("static voice lines", () => {
  it("serves /audio/voice/*.mp3 as audio/mpeg with the file bytes", async () => {
    dir = await mkdtemp(join(tmpdir(), "hc-http-"));
    await writeFile(join(dir, "a.ts"), "export {};\n");
    const webRoot = join(dir, "web");
    await mkdir(join(webRoot, "audio", "voice"), { recursive: true });
    await writeFile(join(webRoot, "index.html"), "<!doctype html><title>v</title>");
    const bytes = Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]);
    await writeFile(join(webRoot, "audio", "voice", "sick-1.mp3"), bytes);
    village = await startVillage({ projectRoot: dir, port: 0, webRoot, log: () => {} });
    const res = await fetch(`http://127.0.0.1:${village.port}/audio/voice/sick-1.mp3`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  });
});
