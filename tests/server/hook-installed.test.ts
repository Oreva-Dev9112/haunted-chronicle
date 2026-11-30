// The server reports whether the Kiro hook file is installed, and flips when it changes (task 23.6).
// **Validates: Requirements 7.3, 8.1**
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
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

const HOOK = JSON.stringify({
  version: "v1",
  hooks: [{ name: "Haunted Chronicle prompt signal", trigger: "UserPromptSubmit", action: { type: "command", command: "node ./dist/cli.js hook" } }],
});

async function boot(withHook: boolean): Promise<number> {
  dir = await mkdtemp(join(tmpdir(), "hc-hook-"));
  await writeFile(join(dir, "a.ts"), "export const a = 1;\n");
  if (withHook) await writeHook();
  village = await startVillage({ projectRoot: dir, port: 0, log: () => {}, webRoot: join(dir, "missing-web") });
  return village.port;
}

async function writeHook(): Promise<void> {
  await mkdir(join(dir, ".kiro", "hooks"), { recursive: true });
  await writeFile(join(dir, ".kiro", "hooks", "haunted-chronicle.json"), HOOK);
}

/** Opens the SSE stream and collects `hookInstalled` from each `world` message. */
function stream(port: number): { values: boolean[]; raw: string[]; close(): void } {
  const values: boolean[] = [];
  const raw: string[] = [];
  let buf = "";
  const req = httpRequest({ host: "127.0.0.1", port, path: "/api/events", headers: { host: `127.0.0.1:${port}` } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!block.startsWith("event: world") || !data) continue;
        raw.push(data);
        values.push((JSON.parse(data) as { hookInstalled: boolean }).hookInstalled);
      }
    });
  });
  req.on("error", () => {});
  req.end();
  return { values, raw, close: () => req.destroy() };
}

async function until(check: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not reached");
}

describe("hookInstalled in the SSE world message", () => {
  it("is true with the hook file, never leaks its contents, and flips to false when it is deleted", async () => {
    const s = stream(await boot(true));
    try {
      await until(() => s.values.length > 0);
      expect(s.values[0]).toBe(true);
      expect(s.raw[0]).not.toContain("dist/cli.js");
      await rm(join(dir, ".kiro", "hooks", "haunted-chronicle.json"));
      await until(() => s.values.at(-1) === false);
    } finally {
      s.close();
    }
  }, 20_000);

  it("is false without the hook file and flips to true when it is created", async () => {
    const s = stream(await boot(false));
    try {
      await until(() => s.values.length > 0);
      expect(s.values[0]).toBe(false);
      await writeHook();
      await until(() => s.values.at(-1) === true);
    } finally {
      s.close();
    }
  }, 20_000);
});
