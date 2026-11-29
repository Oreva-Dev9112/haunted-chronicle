import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { parseFinishStatus } from "@core/api";
import { parseServerInfo, parseServerInfoText, pingMatches } from "@core/server-info";
import type { Snapshot } from "@core/types";
import { applyPromptSignal, deriveWorldState } from "@core/world";
import { PROMPT_NAME, PROMPT_TEXT } from "../../src/mcp/prompt";
import { VillageClient, canonicalRoot } from "../../src/mcp/client";
import {
  DECLARE_FINISHED_ALREADY,
  TOOL_NAMES,
  declareFinishedRefusal,
  declareFinishedText,
  registerTools,
  formatHaunting,
  formatWorldStatus,
  hauntingItems,
  worldStatus,
} from "../../src/mcp/tools";

const snapshot: Snapshot = {
  projectName: "p",
  files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }, { path: "tests/a.test.ts" }],
  omittedFileCount: 0,
  importEdges: [
    { from: "tests/a.test.ts", to: "src/a.ts" },
    { from: "src/b.ts", to: "src/a.ts" },
  ],
  tasks: [
    { specName: "demo", line: 3, text: "Do the thing", done: false, optional: false },
    { specName: "demo", line: 4, text: "Done thing", done: true, optional: false },
  ],
  testFailures: [
    {
      testFile: "tests/a.test.ts",
      message: "expected 1 to be 2",
      stackFrames: [{ path: "src/a.ts", line: 42 }],
    },
  ],
  secretFindings: [{ path: "src/c.ts", line: 7, pattern: "AWS access key" }],
};

const world = deriveWorldState(snapshot, null, { nowMs: 0 }).world;

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

describe("whats_haunting formatting", () => {
  it("lists every problem with real path, line, and description", () => {
    const items = hauntingItems({ snapshot, world });
    expect(items).toEqual([
      { path: "src/a.ts", line: 42, description: "Failing test tests/a.test.ts breaks here: expected 1 to be 2" },
      { path: "src/b.ts", line: null, description: "Sick because it imports sick file src/a.ts" },
      { path: "src/c.ts", line: 7, description: "Possible secret (AWS access key)" },
      { path: ".kiro/specs/demo/tasks.md", line: 3, description: "Unticked task in spec demo: Do the thing" },
    ]);
    const text = formatHaunting(items);
    expect(text.split("\n")).toEqual([
      "4 problems haunting this project:",
      "- src/a.ts:42 - Failing test tests/a.test.ts breaks here: expected 1 to be 2",
      "- src/b.ts - Sick because it imports sick file src/a.ts",
      "- src/c.ts:7 - Possible secret (AWS access key)",
      "- .kiro/specs/demo/tasks.md:3 - Unticked task in spec demo: Do the thing",
    ]);
  });

  it("does not depend on the Phase", () => {
    const cursed = applyPromptSignal(world, { nowMs: 1 }).world;
    expect(cursed.phase).toBe("cursed");
    expect(hauntingItems({ snapshot, world: cursed })).toEqual(hauntingItems({ snapshot, world }));
  });

  it("returns an empty list and a clear text when nothing is wrong", () => {
    const clean: Snapshot = { ...snapshot, importEdges: [], tasks: [], testFailures: [], secretFindings: [] };
    const items = hauntingItems({ snapshot: clean, world: deriveWorldState(clean, null, { nowMs: 0 }).world });
    expect(items).toEqual([]);
    expect(formatHaunting(items)).toBe("Nothing is haunting this project. There are no problems.");
  });
});

describe("world_status", () => {
  it("reports the counts and flags of the real state", () => {
    const s = worldStatus({ snapshot, world });
    expect(s).toMatchObject({
      phase: "cozy",
      fileCount: 4,
      sickCitizenCount: 3,
      untickedTaskCount: 1,
      secretFindingCount: 1,
      finished: false,
    });
    expect(s.districtCount).toBe(world.districts.length);
    expect(formatWorldStatus(s)).toContain("Unticked tasks: 1");
  });
});

describe("declare_finished and prompt", () => {
  it("exposes the three tools and the prompt", () => {
    expect(TOOL_NAMES).toEqual(["whats_haunting", "world_status", "declare_finished"]);
    expect(PROMPT_NAME).toBe("whats-haunting-my-world");
    expect(PROMPT_TEXT).toContain("whats_haunting");
  });

  it("refuses and tells the user to press the button themselves, with the village URL", () => {
    const text = declareFinishedText({ finished: false, canFinish: true }, "http://127.0.0.1:4173/");
    expect(text).toContain("Only you can declare this project finished. I cannot do it for you.");
    expect(text).toContain("http://127.0.0.1:4173/");
    expect(text).toContain('press the "It is finished" button yourself');
    expect(text).toContain("The button is ready.");
  });

  it("says the village still has problems when the gate is closed", () => {
    const text = declareFinishedText({ finished: false, canFinish: false }, "http://127.0.0.1:4173/");
    expect(text).toContain("still has problems");
    expect(text).toContain("whats_haunting");
    expect(text).not.toContain("The button is ready.");
  });

  it("still refuses sensibly when the URL is unknown", () => {
    expect(declareFinishedRefusal({ canFinish: true }, null)).toContain('press the "It is finished" button yourself');
  });

  it("reports an already-declared project", () => {
    expect(declareFinishedText({ finished: true, canFinish: true }, "http://x/")).toBe(
      "The user has already declared this project finished. Nothing more to do.",
    );
  });
});

describe("declare_finished through the client", () => {
  async function setup(finishReply: () => Response | Promise<Response>) {
    const root = canonicalRoot(await mkdtemp(join(tmpdir(), "hc-mcp-")));
    roots.push(root);
    await mkdir(join(root, ".haunted"));
    await writeFile(
      join(root, ".haunted", "server.json"),
      JSON.stringify({ app: "haunted-chronicle", pid: process.pid, port: 4173, projectRoot: root, startedAt: 1 }),
    );
    const calls: { url: string; method: string }[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/__haunted_ping")) {
        return new Response(JSON.stringify({ app: "haunted-chronicle", projectRoot: root, pid: process.pid }), { status: 200 });
      }
      if (url.endsWith("/api/finish-status")) return finishReply();
      throw new Error("unexpected request " + url);
    }) as typeof fetch;
    const client = new VillageClient(root, { fetch: fakeFetch, log: () => {} });
    const server = new McpServer({ name: "t", version: "0" });
    registerTools(server, client);
    const mcp = new Client({ name: "c", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), mcp.connect(b)]);
    return { mcp, calls };
  }
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");

  it("refuses with the live URL and only ever issues GET /api/finish-status", async () => {
    const { mcp, calls } = await setup(() => json({ finished: false, canFinish: true }));
    const r = await mcp.callTool({ name: "declare_finished", arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain("http://127.0.0.1:4173/");
    expect(textOf(r)).toContain("The button is ready.");
    const api = calls.filter((c) => c.url.includes("/api/"));
    expect(api).toEqual([{ url: "http://127.0.0.1:4173/api/finish-status", method: "GET" }]);
    expect(calls.some((c) => c.method !== "GET")).toBe(false);
    expect(calls.some((c) => /\/api\/finish(\?|$)/.test(c.url))).toBe(false);
  });

  it("reports canFinish false and the already-finished message", async () => {
    const closed = await setup(() => json({ finished: false, canFinish: false }));
    expect(textOf(await closed.mcp.callTool({ name: "declare_finished", arguments: {} }))).toContain("still has problems");
    const done = await setup(() => json({ finished: true, canFinish: true }));
    expect(textOf(await done.mcp.callTool({ name: "declare_finished", arguments: {} }))).toBe(DECLARE_FINISHED_ALREADY);
  });

  it("reports an error when the village server cannot be reached or replies badly", async () => {
    const down = await setup(() => {
      throw new TypeError("fetch failed");
    });
    const r1 = await down.mcp.callTool({ name: "declare_finished", arguments: {} });
    expect(r1.isError).toBe(true);
    expect(textOf(r1)).toContain("not reachable");
    const bad = await setup(() => json({ finished: "yes" }));
    const r2 = await bad.mcp.callTool({ name: "declare_finished", arguments: {} });
    expect(r2.isError).toBe(true);
    expect(textOf(r2)).toContain("unexpected reply from the village server");
  });

  it("has an empty input schema and a description saying it cannot set the flag", async () => {
    const { mcp } = await setup(() => json({ finished: false, canFinish: false }));
    const tool = (await mcp.listTools()).tools.find((t) => t.name === "declare_finished");
    expect(tool?.description).toContain("cannot set the Finished flag");
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual([]);
  });
});

describe("parseFinishStatus", () => {
  it("accepts the server reply as a value or JSON text", () => {
    const r = { finished: false, canFinish: true };
    expect(parseFinishStatus(r)).toEqual({ response: r });
    expect(parseFinishStatus(JSON.stringify(r))).toEqual({ response: r });
  });

  it("rejects bad shapes without throwing", () => {
    for (const bad of ["{nope", "null", "[]", "42", {}, { finished: true }, { finished: "true", canFinish: true }, { finished: true, canFinish: 1 }]) {
      expect(parseFinishStatus(bad)).toHaveProperty("error");
    }
  });
});

describe("core server-info parser", () => {
  const info = { app: "haunted-chronicle", pid: 42, port: 4173, projectRoot: "/p", startedAt: 1 };
  it("accepts a valid file and a starting file, rejects malformed ones", () => {
    expect(parseServerInfo(info)).toEqual(info);
    expect(parseServerInfo({ ...info, port: null })?.port).toBeNull();
    expect(parseServerInfo({ ...info, app: "other" })).toBeUndefined();
    expect(parseServerInfo({ ...info, port: 70000 })).toBeUndefined();
    expect(parseServerInfoText("{not json")).toBeUndefined();
  });
  it("matches a ping only for the same app and project root", () => {
    expect(pingMatches({ app: "haunted-chronicle", projectRoot: "/p", pid: 1 }, "/p")).toBe(true);
    expect(pingMatches({ app: "haunted-chronicle", projectRoot: "/q", pid: 1 }, "/p")).toBe(false);
    expect(pingMatches(null, "/p")).toBe(false);
  });
});
