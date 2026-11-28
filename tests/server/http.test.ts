import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startVillage, type RunningVillage } from "../../src/server/start";

let dir: string;
let village: RunningVillage | undefined;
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
});
