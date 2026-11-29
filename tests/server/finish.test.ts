import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createToken, injectToken, tokenMatches } from "../../src/server/token";
import { startVillage, type VillageHandle } from "../../src/server/start";

let dir: string;
let village: VillageHandle | undefined;
afterEach(async () => {
  await village?.close();
  village = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function raw(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", fail);
    req.end();
  });
}

const TASKS_OPEN = "- [ ] 1. Do a thing\n";
const TASKS_DONE = "- [x] 1. Do a thing\n";

interface Project {
  tasks?: string;
  secret?: boolean;
  failing?: boolean;
}

async function boot(p: Project = {}): Promise<{ port: number; token: string }> {
  dir = await mkdtemp(join(tmpdir(), "hc-finish-"));
  await writeFile(join(dir, "a.ts"), "export const a = 1;\n");
  await mkdir(join(dir, "web"));
  await writeFile(join(dir, "web", "index.html"), "<!doctype html><html><head><title>t</title></head><body></body></html>");
  if (p.tasks !== undefined) {
    await mkdir(join(dir, ".kiro", "specs", "s"), { recursive: true });
    await writeFile(join(dir, ".kiro", "specs", "s", "tasks.md"), p.tasks);
  }
  if (p.secret) {
    await writeFile(join(dir, "k.ts"), `export const k = "${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}";\n`);
  }
  if (p.failing) {
    await writeFile(join(dir, "a.test.ts"), "export {};\n");
    await mkdir(join(dir, ".haunted"));
    await writeFile(
      join(dir, ".haunted", "test-results.json"),
      JSON.stringify({
        testResults: [
          {
            name: join(dir, "a.test.ts"),
            status: "failed",
            message: "",
            assertionResults: [{ status: "failed", failureMessages: ["Error: boom\n    at " + join(dir, "a.ts") + ":1:1"] }],
          },
        ],
      }),
    );
  }
  village = await startVillage({ projectRoot: dir, port: 0, log: () => {}, webRoot: join(dir, "web") });
  const page = await raw(village.port, "GET", "/");
  const token = /name="haunted-token" content="([0-9a-f]+)"/.exec(page.body)![1]!;
  return { port: village.port, token };
}

const post = (port: number, token: string | undefined, origin: string | undefined) =>
  raw(port, "POST", "/api/finish", {
    ...(token === undefined ? {} : { "x-haunted-token": token }),
    ...(origin === undefined ? {} : { origin }),
  });

async function cursed(port: number): Promise<void> {
  await raw(port, "POST", "/api/prompt-signal");
}

async function until(check: () => Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not reached");
}

const status = async (port: number) => JSON.parse((await raw(port, "GET", "/api/finish-status")).body);

describe("token helpers", () => {
  it("makes 128-bit hex tokens that compare in constant time", () => {
    const t = createToken();
    expect(t).toMatch(/^[0-9a-f]{32}$/);
    expect(createToken()).not.toBe(t);
    expect(tokenMatches(t, t)).toBe(true);
    expect(tokenMatches(t, t.slice(1))).toBe(false);
    expect(tokenMatches(t, undefined)).toBe(false);
  });

  it("escapes the token and injects after <head>", () => {
    const html = injectToken("<html><head></head></html>", 'a"<b>');
    expect(html).toContain('<head><meta name="haunted-token" content="a&quot;&lt;b&gt;">');
  });
});

describe("POST /api/finish", () => {
  it("serves the token only in index.html, with no-store", async () => {
    const { port, token } = await boot();
    const page = await raw(port, "GET", "/");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.body).toContain(`<meta name="haunted-token" content="${token}">`);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
  });

  it("rejects a missing or wrong token and a missing or foreign Origin with 403", async () => {
    const { port, token } = await boot();
    await cursed(port);
    const ok = `http://127.0.0.1:${port}`;
    expect((await post(port, undefined, ok)).status).toBe(403);
    expect((await post(port, "0".repeat(32), ok)).status).toBe(403);
    expect((await post(port, token, "http://evil.example")).status).toBe(403);
    expect((await post(port, token, `http://127.0.0.1:${port + 1}`)).status).toBe(403);
    expect((await post(port, token, undefined)).status).toBe(403);
    expect((await status(port)).finished).toBe(false);
  });

  it("allows only POST", async () => {
    const { port } = await boot();
    expect((await raw(port, "GET", "/api/finish")).status).toBe(405);
    expect((await raw(port, "POST", "/api/finish-status")).status).toBe(405);
    const res = await raw(port, "GET", "/api/finish", { origin: "http://evil.example" });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("answers 409 while the phase is cozy", async () => {
    const { port, token } = await boot();
    const res = await post(port, token, `http://127.0.0.1:${port}`);
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).blockers).toEqual(["phase"]);
    expect(await status(port)).toEqual({ finished: false, canFinish: false });
  });

  it("answers 409 with an unticked required task", async () => {
    const { port, token } = await boot({ tasks: TASKS_OPEN });
    await cursed(port);
    const res = await post(port, token, `http://localhost:${port}`);
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).blockers).toEqual(["tasks"]);
  });

  it("answers 409 with a secret", async () => {
    const { port, token } = await boot({ secret: true });
    await cursed(port);
    const res = await post(port, token, `http://127.0.0.1:${port}`);
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).blockers).toContain("secrets");
  });

  it("answers 409 with a sick citizen", async () => {
    const { port, token } = await boot({ failing: true });
    await cursed(port);
    const res = await post(port, token, `http://127.0.0.1:${port}`);
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).blockers).toContain("sick");
  });

  it("answers 200 when clean and cursed, ignoring optional tasks, and adds one finished entry", async () => {
    const { port, token } = await boot({ tasks: TASKS_DONE + "- [ ]* 2. Optional thing\n" });
    expect(await status(port)).toEqual({ finished: false, canFinish: false });
    await cursed(port);
    expect(await status(port)).toEqual({ finished: false, canFinish: true });
    const res = await post(port, token, `http://127.0.0.1:${port}`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ finished: true });
    expect(await status(port)).toEqual({ finished: true, canFinish: true });
    // A repeat is harmless.
    expect((await post(port, token, `http://127.0.0.1:${port}`)).status).toBe(200);
    // Prompt signals leave the flag alone.
    await cursed(port);
    expect((await status(port)).finished).toBe(true);
    const state = JSON.parse((await raw(port, "GET", "/api/state")).body);
    expect(state.world.finished).toBe(true);
    await until(async () => {
      const w = JSON.parse((await raw(port, "GET", "/api/state")).body).world;
      return w.chronicle.some((e: { eventType: string }) => e.eventType === "finished");
    });
  });

  it("clears the flag when a required task is unticked afterwards", async () => {
    const { port, token } = await boot({ tasks: TASKS_DONE });
    await cursed(port);
    expect((await post(port, token, `http://127.0.0.1:${port}`)).status).toBe(200);
    // An unrelated clean change keeps it.
    await writeFile(join(dir, "b.ts"), "export const b = 2;\n");
    await until(async () => {
      const s = JSON.parse((await raw(port, "GET", "/api/state")).body);
      return s.world.citizens.some((c: { path: string }) => c.path === "b.ts");
    });
    expect((await status(port)).finished).toBe(true);
    await writeFile(join(dir, ".kiro", "specs", "s", "tasks.md"), TASKS_OPEN);
    await until(async () => (await status(port)).finished === false);
    expect(await status(port)).toEqual({ finished: false, canFinish: false });
  }, 20_000);

  it("never exposes the token outside index.html", async () => {
    const { port, token } = await boot({ tasks: TASKS_DONE });
    await cursed(port);
    await post(port, token, `http://127.0.0.1:${port}`);
    const bodies = [
      (await raw(port, "GET", "/api/state")).body,
      (await raw(port, "GET", "/__haunted_ping")).body,
      (await raw(port, "GET", "/api/finish-status")).body,
      (await post(port, "bad", `http://127.0.0.1:${port}`)).body,
      await readFile(join(dir, ".haunted", "server.json"), "utf8"),
    ];
    const events = await new Promise<string>((done, fail) => {
      const req = httpRequest({ host: "127.0.0.1", port, path: "/api/events", headers: { host: `127.0.0.1:${port}` } }, (res) => {
        res.setEncoding("utf8");
        res.once("data", (c) => {
          res.destroy();
          done(c as string);
        });
      });
      req.on("error", fail);
      req.end();
    });
    bodies.push(events);
    for (const b of bodies) expect(b).not.toContain(token);
  });
});
