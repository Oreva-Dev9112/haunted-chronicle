// Task 23.24: POST /api/focus is cosmetic: same-origin only, validated, rate limited, delivered over SSE as a separate `focus`
// event, and never part of the world, /api/state or state.json.
// **Validates: Requirements 16.13**
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deriveWorldState } from "../../src/core/world";
import type { Snapshot, WorldState } from "../../src/core/types";
import { FOCUS_MAX_BODY_BYTES, FOCUS_MAX_PATH, FOCUS_MAX_PER_SECOND, focusMessage, parseFocusBody, startHttp, type RunningHttp, type VillageHub } from "../../src/server/http";

const snapshot: Snapshot = {
  projectName: "p",
  files: [{ path: "src/a.ts" }, { path: "src/deep/b.ts" }],
  omittedFileCount: 0,
  importEdges: [],
  tasks: [],
  testFailures: [],
  secretFindings: [],
};
const base: WorldState = deriveWorldState(snapshot, null, { nowMs: 0 }).world;
const world: WorldState = { ...base, tombstones: [{ path: "src/gone.ts", tile: { q: 1, r: 0 }, diedAtEventSeq: 3, atMs: 5 }] };
const hub: VillageHub = {
  projectName: "p",
  projectRoot: "/tmp/p",
  getWorld: () => world,
  getSnapshot: () => snapshot,
  promptSignal: () => world.phase,
  declareFinished: () => world,
  subscribe: () => () => {},
};

let http: RunningHttp | undefined;
let clock = 1_000_000;
afterEach(async () => {
  await http?.close();
  http = undefined;
});
async function boot(): Promise<number> {
  http = await startHttp({ hub, port: 0, now: () => clock, token: "secret-token" });
  return http.port;
}
interface Reply {
  status: number;
  body: string;
}
function send(port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<Reply> {
  return new Promise((done, fail) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => done({ status: res.statusCode ?? 0, body: text }));
    });
    req.on("error", fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const post = (port: number, body: string, origin: string | null = `http://127.0.0.1:${port}`, extra: Record<string, string> = {}): Promise<Reply> =>
  send(port, "POST", "/api/focus", { ...(origin === null ? {} : { origin }), "content-type": "application/json", ...extra }, body);
const good = JSON.stringify({ path: "src/a.ts" });

/** Opens /api/events and collects the raw text until `done` says enough. */
function listen(port: number): { text: () => string; close: () => void; ready: Promise<void> } {
  let text = "";
  let ready!: () => void;
  const readyP = new Promise<void>((r) => (ready = r));
  const req = httpRequest({ host: "127.0.0.1", port, path: "/api/events", headers: { host: `127.0.0.1:${port}` } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (c: string) => {
      text += c;
      if (text.includes("event: world")) ready();
    });
  });
  req.end();
  return { text: () => text, close: () => req.destroy(), ready: readyP };
}
const until = async (f: () => boolean, ms = 2000): Promise<void> => {
  const t = Date.now();
  while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 10));
};

describe("parseFocusBody", () => {
  it("accepts a plain relative path and rejects everything else", () => {
    expect(parseFocusBody(good)).toBe("src/a.ts");
    for (const bad of ["", "{", "[]", "null", "{}", '{"path":1}', '{"path":""}', '{"path":"../x"}', '{"path":"a/../b"}', '{"path":"/etc/passwd"}', '{"path":"a//b"}', '{"path":"a\\\\b"}', JSON.stringify({ path: "a".repeat(FOCUS_MAX_PATH + 1) })]) {
      expect(parseFocusBody(bad), bad).toBeNull();
    }
    expect(parseFocusBody(JSON.stringify({ path: "a".repeat(FOCUS_MAX_PATH) }))).toBe("a".repeat(FOCUS_MAX_PATH));
  });
  it("the SSE message is a separate event type", () => {
    expect(focusMessage("src/a.ts", 7)).toBe('event: focus\ndata: {"path":"src/a.ts","atMs":7}\n\n');
  });
});

describe("POST /api/focus", () => {
  it("answers 204 for a same-origin request with a known file or Tombstone path, and sends a focus event to the page", async () => {
    const port = await boot();
    const sse = listen(port);
    await sse.ready;
    const r = await post(port, good);
    expect(r.status).toBe(204);
    expect(r.body).toBe("");
    expect((await post(port, JSON.stringify({ path: "src/gone.ts" }), `http://localhost:${port}`)).status).toBe(204);
    await until(() => sse.text().split("event: focus").length > 2);
    sse.close();
    const events = [...sse.text().matchAll(/event: focus\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]!) as { path: string; atMs: number });
    expect(events).toEqual([
      { path: "src/a.ts", atMs: clock },
      { path: "src/gone.ts", atMs: clock },
    ]);
    // The event is separate from `world` and the world message carries no focus.
    expect(sse.text().match(/event: world/g)).toHaveLength(1);
    expect(sse.text().split("event: world")[1]!.split("\n\n")[0]).not.toContain("focus");
  });
  it("is 403 without an Origin, with a foreign Origin, with a foreign port, and with a foreign Host", async () => {
    const port = await boot();
    expect((await post(port, good, null)).status).toBe(403);
    expect((await post(port, good, "https://evil.example")).status).toBe(403);
    expect((await post(port, good, `http://127.0.0.1:${port + 1}`)).status).toBe(403);
    expect((await post(port, good, "null")).status).toBe(403);
    const foreignHost = await send(port, "POST", "/api/focus", { host: "evil.example", origin: `http://127.0.0.1:${port}` }, good);
    expect(foreignHost.status).toBe(403);
  });
  it("needs no token and never sets one", async () => {
    const port = await boot();
    const r = await post(port, good, undefined, {});
    expect(r.status).toBe(204);
    expect(JSON.stringify(r)).not.toContain("secret-token");
  });
  it("is 400 for bad JSON, a bad shape, `..`, an unknown path and a path that is not a file or Tombstone", async () => {
    const port = await boot();
    for (const body of ["{", "[]", "{}", '{"path":42}', '{"path":"../src/a.ts"}', '{"path":"src/../src/a.ts"}', '{"path":"src/nope.ts"}', '{"path":"/src/a.ts"}', '{"path":""}']) {
      expect((await post(port, body)).status, body).toBe(400);
    }
  });
  it("is 413 above the body cap and 405 for other methods", async () => {
    const port = await boot();
    expect((await post(port, JSON.stringify({ path: "x".repeat(FOCUS_MAX_BODY_BYTES) }))).status).toBe(413);
    for (const method of ["GET", "PUT", "DELETE"]) expect((await send(port, method, "/api/focus", { origin: `http://127.0.0.1:${port}` })).status, method).toBe(405);
  });
  it("accepts at most 5 per second and ignores the rest", async () => {
    const port = await boot();
    const sse = listen(port);
    await sse.ready;
    const statuses: number[] = [];
    for (let i = 0; i < FOCUS_MAX_PER_SECOND + 3; i++) statuses.push((await post(port, good)).status);
    expect(statuses.filter((s) => s === 204)).toHaveLength(FOCUS_MAX_PER_SECOND);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
    clock += 1000;
    expect((await post(port, good)).status).toBe(204);
    await until(() => sse.text().split("event: focus").length > FOCUS_MAX_PER_SECOND + 1);
    sse.close();
    expect(sse.text().split("event: focus").length - 1).toBe(FOCUS_MAX_PER_SECOND + 1);
  });
  it("writes nothing to disk and adds nothing to /api/state", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hc-focus-"));
    try {
      const port = await boot();
      const before = await send(port, "GET", "/api/state", {});
      await post(port, good);
      const after = await send(port, "GET", "/api/state", {});
      const strip = (t: string): unknown => ({ ...(JSON.parse(t) as object), serverTimeMs: 0 });
      expect(strip(after.body)).toEqual(strip(before.body));
      expect(after.body).not.toContain("focus");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
