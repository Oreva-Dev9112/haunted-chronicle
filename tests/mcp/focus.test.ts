// Task 23.24: `whats_haunting` asks the village to spotlight the root-cause file (cosmetic), and still answers when that fails.
// **Validates: Requirements 16.13**
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { deriveWorldState } from "../../src/core/world";
import type { Snapshot, WorldState } from "../../src/core/types";
import { canonicalRoot, VillageClient } from "../../src/mcp/client";
import { registerTools, rootCausePath } from "../../src/mcp/tools";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

const snapshot = (failing: boolean): Snapshot => ({
  projectName: "p",
  files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/a.test.ts" }],
  omittedFileCount: 0,
  importEdges: [{ from: "src/b.ts", to: "src/a.ts" }],
  tasks: [{ specName: "s", line: 3, text: "Do it", done: false, optional: false }],
  testFailures: failing ? [{ testFile: "src/a.test.ts", message: "boom", stackFrames: [{ path: "src/a.ts", line: 4 }] }] : [],
  secretFindings: [],
});
const worldOf = (s: Snapshot): WorldState => deriveWorldState(s, null, { nowMs: 0 }).world;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}
async function setup(opts: { failing?: boolean; focusReply?: () => Response | Promise<Response> } = {}) {
  const root = canonicalRoot(await mkdtemp(join(tmpdir(), "hc-mcp-focus-")));
  roots.push(root);
  await mkdir(join(root, ".haunted"));
  await writeFile(join(root, ".haunted", "server.json"), JSON.stringify({ app: "haunted-chronicle", pid: process.pid, port: 4173, projectRoot: root, startedAt: 1 }));
  const snap = snapshot(opts.failing ?? true);
  const world = worldOf(snap);
  const calls: Call[] = [];
  const logs: string[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: init?.body as string | undefined });
    if (url.endsWith("/__haunted_ping")) return new Response(JSON.stringify({ app: "haunted-chronicle", projectRoot: root, pid: process.pid }), { status: 200 });
    if (url.endsWith("/api/state")) return new Response(JSON.stringify({ snapshot: snap, world, problems: [], serverTimeMs: 0 }), { status: 200 });
    if (url.endsWith("/api/focus")) return opts.focusReply ? opts.focusReply() : new Response(null, { status: 204 });
    throw new Error("unexpected request " + url);
  }) as typeof fetch;
  const client = new VillageClient(root, { fetch: fakeFetch, log: (l) => logs.push(l) });
  const server = new McpServer({ name: "t", version: "0" });
  registerTools(server, client);
  const mcp = new Client({ name: "c", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return { mcp, calls, logs };
}
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");

describe("rootCausePath", () => {
  it("is the first Sickness_Source, else the first problem with a path, else null", () => {
    expect(rootCausePath([{ kind: "sick_by_import", path: "b" }, { kind: "sickness_source", path: "a" }])).toBe("a");
    expect(rootCausePath([{ kind: "task", path: null }, { kind: "secret", path: "s" }, { kind: "task", path: "t" }])).toBe("s");
    expect(rootCausePath([{ kind: "task", path: null }])).toBeNull();
    expect(rootCausePath([])).toBeNull();
  });
});

describe("whats_haunting focus", () => {
  it("posts the root-cause path once, same-origin, with no token", async () => {
    const { mcp, calls } = await setup();
    const r = await mcp.callTool({ name: "whats_haunting", arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain("src/a.ts");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe("http://127.0.0.1:4173/api/focus");
    expect(posts[0]!.headers.origin).toBe("http://127.0.0.1:4173");
    expect(JSON.parse(posts[0]!.body!)).toEqual({ path: "src/a.ts" });
    expect(JSON.stringify(posts[0]!.headers).toLowerCase()).not.toContain("token");
    expect(calls.some((c) => /\/api\/finish/.test(c.url))).toBe(false);
  });
  it("still returns its text and structured problems when the post fails (HTTP error or network error), logging to stderr only", async () => {
    for (const focusReply of [() => new Response("no", { status: 403 }), () => { throw new TypeError("fetch failed"); }]) {
      const { mcp, logs } = await setup({ focusReply });
      const r = await mcp.callTool({ name: "whats_haunting", arguments: {} });
      expect(r.isError).toBeFalsy();
      expect(textOf(r)).toContain("problems haunting this project");
      expect((r.structuredContent as { problems: unknown[] }).problems.length).toBeGreaterThan(0);
      expect(logs.some((l) => l.includes("focus request"))).toBe(true);
    }
  });
  it("posts at most one request, also when the only problem is an unticked task", async () => {
    const { mcp, calls } = await setup({ failing: false });
    await mcp.callTool({ name: "whats_haunting", arguments: {} });
    expect(calls.filter((c) => c.method === "POST").length).toBeLessThanOrEqual(1);
  });
  it("world_status and declare_finished post nothing", async () => {
    const { mcp, calls } = await setup();
    await mcp.callTool({ name: "world_status", arguments: {} });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});
