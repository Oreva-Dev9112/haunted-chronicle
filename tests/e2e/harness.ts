// End-to-end harness (task 23.1, requirements 1.1, 22.1).
// Builds a throwaway fixture project under os.tmpdir(), starts the BUILT CLI in it, and offers
// helpers for /api/state, file edits, task ticks, the prompt hook, the finish button, and MCP calls.
// It never touches this repo's `.haunted/` or the shipped demo recording.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStateResponse, type StateResponse } from "@core/api";
import { PING_PATH, SERVER_INFO_FILE, parseServerInfoText, pingMatches, isPingReply } from "@core/server-info";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CLI = join(REPO_ROOT, "dist", "cli.js");
const WEB_INDEX = join(REPO_ROOT, "dist", "web", "index.html");

/** Generous but bounded per-test timeout for e2e tests. */
export const E2E_TIMEOUT_MS = 60_000;
const START_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;
const MCP_TIMEOUT_MS = 20_000;
/** The village's default port; a developer's own village may be running there. */
const DEFAULT_PORT_TO_AVOID = 4173;

/** Fixture files, relative to the fixture root. `src/app/calc.ts` imports `src/lib/math.ts`. */
export const FIXTURE_FILES: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify(
    { name: "e2e-fixture", private: true, type: "module", scripts: { test: "vitest --run" }, devDependencies: { vitest: "*" } },
    null,
    2,
  ),
  ".gitignore": "node_modules\n",
  "src/lib/math.ts": "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
  "src/app/calc.ts":
    'import { add } from "../lib/math";\n\nexport function total(xs: number[]): number {\n  return xs.reduce((acc, x) => add(acc, x), 0);\n}\n',
  "src/app/format.ts": 'import { total } from "./calc";\n\nexport function label(xs: number[]): string {\n  return `total ${total(xs)}`;\n}\n',
  "tests/math.test.ts":
    'import { expect, test } from "vitest";\nimport { add } from "../src/lib/math";\n\ntest("add", () => {\n  expect(add(2, 3)).toBe(5);\n});\n',
  "tests/calc.test.ts":
    'import { expect, test } from "vitest";\nimport { total } from "../src/app/calc";\n\ntest("total", () => {\n  expect(total([1, 2, 3])).toBe(6);\n});\n',
  ".kiro/specs/demo/tasks.md": [
    "# Tasks",
    "",
    "- [ ] 1. Add subtraction to src/lib",
    "- [ ] 2. Show totals from src/app",
    "- [ ] 3. Write the release notes",
    "- [ ]* 4. Optional: benchmark src/lib",
    "",
  ].join("\n"),
};

function assertBuilt(): void {
  const missing = [CLI, WEB_INDEX].filter((p) => !existsSync(p));
  if (missing.length > 0) {
    throw new Error(`e2e tests need the built CLI and web app (missing: ${missing.join(", ")}). Run npm run build first.`);
  }
}

/** Child env without the outer Vitest's worker variables, so the fixture's own Vitest runs cleanly. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("VITEST")) env[k] = v;
  return env;
}

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((done, fail) => {
      const srv = createServer();
      srv.once("error", fail);
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        srv.close(() => (typeof addr === "object" && addr ? done(addr.port) : fail(new Error("no port"))));
      });
    });
    if (port !== DEFAULT_PORT_TO_AVOID) return port;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (exited(child)) return Promise.resolve(true);
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      done(true);
    });
  });
}

export interface McpResult {
  text: string;
  isError: boolean;
}

export interface Harness {
  /** Canonical (realpath) fixture root. */
  root: string;
  port: number;
  baseUrl: string;
  /** Server stdout and stderr so far (for failure messages). */
  serverOutput(): string;
  getState(): Promise<StateResponse>;
  waitForState(predicate: (s: StateResponse) => boolean, timeoutMs?: number): Promise<StateResponse>;
  editFile(rel: string, content: string): Promise<void>;
  readFixture(rel: string): Promise<string>;
  /** Ticks the first unticked task on a 1-based line number of `.kiro/specs/demo/tasks.md`, or containing `text`. */
  tickTask(match: number | string): Promise<void>;
  /** Runs `node dist/cli.js hook` in the fixture, like Kiro's Prompt Submit hook. */
  sendPrompt(): Promise<{ code: number | null; stdout: string; stderr: string }>;
  /** GET / and read the `haunted-token` meta tag, as the village page does. */
  readToken(): Promise<string>;
  /** POST /api/finish with the token and a same-origin Origin header. */
  declareFinished(token?: string): Promise<{ status: number; body: unknown }>;
  /** Spawns `node dist/cli.js mcp` in the fixture and calls one tool over JSON-RPC stdio. */
  callMcp(toolName: string, args?: Record<string, unknown>): Promise<McpResult>;
  /** Stops every child, checks `server.json` was removed, deletes the temp dir. Safe to call twice. */
  cleanup(): Promise<void>;
}

export const TASKS_FILE = ".kiro/specs/demo/tasks.md";

/** Creates the fixture project and starts the built village server in it. */
export async function startHarness(): Promise<Harness> {
  assertBuilt();
  const base = await realpath(await mkdtemp(join(tmpdir(), "haunted-e2e-")));
  const root = join(base, "project");
  const cacheDir = join(base, "vite-cache");
  const children = new Set<ChildProcess>();
  let server: ChildProcess | undefined;
  let output = "";
  let cleaned = false;

  const track = (child: ChildProcess): ChildProcess => {
    children.add(child);
    child.once("exit", () => children.delete(child));
    return child;
  };

  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    const problems: string[] = [];
    for (const child of [...children]) {
      if (exited(child)) continue;
      child.kill("SIGTERM");
      if (!(await waitExit(child, EXIT_TIMEOUT_MS))) {
        problems.push(`pid ${child.pid} ignored SIGTERM; killed`);
        child.kill("SIGKILL");
        await waitExit(child, EXIT_TIMEOUT_MS);
      }
    }
    if (server && existsSync(join(root, SERVER_INFO_FILE))) problems.push(`${SERVER_INFO_FILE} was not removed on shutdown`);
    await rm(base, { recursive: true, force: true });
    if (problems.length > 0) throw new Error(`e2e cleanup: ${problems.join("; ")}`);
  };

  try {
    for (const [rel, content] of Object.entries(FIXTURE_FILES)) {
      await mkdir(dirname(join(root, rel)), { recursive: true });
      await writeFile(join(root, rel), content);
    }
    // Vite's cache stays outside both the fixture and this repo's node_modules.
    await writeFile(
      join(root, "vitest.config.ts"),
      `import { defineConfig } from "vitest/config";\n\nexport default defineConfig({\n  cacheDir: ${JSON.stringify(cacheDir)},\n  test: { include: ["tests/**/*.test.ts"] },\n});\n`,
    );
    await symlink(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "dir");

    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    server = track(
      spawn(process.execPath, [CLI, "start", "--no-open", "--port", String(port)], {
        cwd: root,
        env: childEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
    server.stdout?.on("data", (d: Buffer) => (output += d.toString()));
    server.stderr?.on("data", (d: Buffer) => (output += d.toString()));

    // Wait for server.json to hold our port and the ping route to answer for this root.
    const deadline = Date.now() + START_TIMEOUT_MS;
    for (;;) {
      if (exited(server)) throw new Error(`village server exited early (code ${server.exitCode}):\n${output}`);
      const info = parseServerInfoText(await readFile(join(root, SERVER_INFO_FILE), "utf8").catch(() => ""));
      if (info?.port === port) {
        const reply = await fetch(`${baseUrl}${PING_PATH}`, { signal: AbortSignal.timeout(1000) })
          .then((r) => r.json() as Promise<unknown>)
          .catch(() => null);
        if (isPingReply(reply) && pingMatches(reply, root)) break;
      }
      if (Date.now() > deadline) throw new Error(`village server not ready after ${START_TIMEOUT_MS} ms:\n${output}`);
      await sleep(100);
    }

    const getState = async (): Promise<StateResponse> => {
      const res = await fetch(`${baseUrl}/api/state`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`GET /api/state: HTTP ${res.status}`);
      const parsed = parseStateResponse(await res.text());
      if ("error" in parsed) throw new Error(`GET /api/state: ${parsed.error}`);
      return parsed.response;
    };

    const runCli = (args: string[], timeoutMs: number) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((done, fail) => {
        const child = track(spawn(process.execPath, [CLI, ...args], { cwd: root, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] }));
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
        child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          fail(new Error(`haunted-chronicle ${args.join(" ")} did not exit within ${timeoutMs} ms`));
        }, timeoutMs);
        child.once("error", fail);
        child.once("exit", (code) => {
          clearTimeout(timer);
          done({ code, stdout, stderr });
        });
        // Kiro passes a JSON context on stdin; the hook drains and ignores it.
        child.stdin?.end(JSON.stringify({ prompt: "e2e" }));
      });

    const readToken = async (): Promise<string> => {
      const html = await (await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(3000) })).text();
      const m = /<meta name="haunted-token" content="([^"]+)">/.exec(html);
      if (!m) throw new Error("GET / has no haunted-token meta tag");
      return m[1]!;
    };

    const callMcp = (toolName: string, args: Record<string, unknown> = {}): Promise<McpResult> =>
      new Promise((done, fail) => {
        const child = track(spawn(process.execPath, [CLI, "mcp"], { cwd: root, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] }));
        let buf = "";
        let stderr = "";
        const finish = (err: Error | null, result?: McpResult) => {
          clearTimeout(timer);
          child.stdin?.end();
          child.kill("SIGTERM");
          if (err) fail(err);
          else done(result!);
        };
        const timer = setTimeout(() => finish(new Error(`MCP ${toolName} timed out after ${MCP_TIMEOUT_MS} ms:\n${stderr}`)), MCP_TIMEOUT_MS);
        const send = (msg: object) => child.stdin?.write(`${JSON.stringify(msg)}\n`);
        child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
        child.once("error", (e) => finish(e));
        child.stdout?.on("data", (d: Buffer) => {
          buf += d.toString();
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            let msg: { id?: number; result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: { message: string } };
            try {
              msg = JSON.parse(line);
            } catch {
              return finish(new Error(`MCP stdout is not JSON-RPC: ${line}`));
            }
            if (msg.error) return finish(new Error(`MCP error: ${msg.error.message}`));
            if (msg.id === 1) {
              send({ jsonrpc: "2.0", method: "notifications/initialized" });
              send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: args } });
            } else if (msg.id === 2) {
              const text = (msg.result?.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
              return finish(null, { text, isError: msg.result?.isError === true });
            }
          }
        });
        send({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "haunted-e2e", version: "0" } },
        });
      });

    return {
      root,
      port,
      baseUrl,
      serverOutput: () => output,
      getState,
      async waitForState(predicate, timeoutMs = 15_000) {
        const end = Date.now() + timeoutMs;
        let last: StateResponse | undefined;
        for (;;) {
          last = await getState();
          if (predicate(last)) return last;
          if (Date.now() > end) {
            throw new Error(`waitForState timed out after ${timeoutMs} ms; last state problems: ${JSON.stringify(last.problems)}`);
          }
          await sleep(150);
        }
      },
      async editFile(rel, content) {
        await mkdir(dirname(join(root, rel)), { recursive: true });
        await writeFile(join(root, rel), content);
      },
      readFixture: (rel) => readFile(join(root, rel), "utf8"),
      async tickTask(match) {
        const path = join(root, TASKS_FILE);
        const lines = (await readFile(path, "utf8")).split("\n");
        const i = typeof match === "number" ? match - 1 : lines.findIndex((l) => /^\s*- \[ \]/.test(l) && l.includes(match));
        if (i < 0 || i >= lines.length || !/^\s*- \[ \]/.test(lines[i]!)) throw new Error(`no unticked task matches ${String(match)}`);
        lines[i] = lines[i]!.replace("- [ ]", "- [x]");
        await writeFile(path, lines.join("\n"));
      },
      sendPrompt: () => runCli(["hook"], 5000),
      readToken,
      async declareFinished(token) {
        const res = await fetch(`${baseUrl}/api/finish`, {
          method: "POST",
          headers: { "x-haunted-token": token ?? (await readToken()), origin: baseUrl },
          signal: AbortSignal.timeout(3000),
        });
        const text = await res.text();
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // keep raw text
        }
        return { status: res.status, body };
      },
      callMcp,
      cleanup,
    };
  } catch (err) {
    await cleanup().catch(() => undefined);
    throw err;
  }
}
