import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSfxPlayer, sfxUrl, ZAP_CANDIDATES } from "../../src/web/audio/sfx";
import type { StormAudio } from "../../src/web/audio/storm";

function fakeAudio(enabled: boolean) {
  const started: number[] = [];
  const ctx = {
    decodeAudioData: async (d: ArrayBuffer) => ({ length: d.byteLength }),
    createBufferSource: () => ({ buffer: null, connect: (n: unknown) => n, disconnect() {}, start: () => started.push(1), onended: null }),
    createGain: () => ({ gain: { value: 1 }, connect: (n: unknown) => n, disconnect() {} }),
  };
  const audio = { enabled, sfxHost: () => ({ ctx, out: {} }), setRecorded() {} } as unknown as StormAudio;
  return { audio, started };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("sfx player (28.5, 28.6)", () => {
  it("has zap-1.mp3 and scream.mp3 in public/audio/sfx", () => {
    expect(statSync("public/audio/sfx/zap-1.mp3").size).toBeGreaterThan(1000);
    expect(statSync("public/audio/sfx/scream.mp3").size).toBeGreaterThan(1000);
    expect(sfxUrl("zap-1", "/")).toBe("/audio/sfx/zap-1.mp3");
  });

  it("skips missing files, plays what decoded, and is silent before decode or with Sound off", async () => {
    const on = fakeAudio(true);
    const requested: string[] = [];
    const player = createSfxPlayer(
      on.audio,
      async (url) => {
        requested.push(url);
        if (url.endsWith("zap-1.mp3") || url.endsWith("scream.mp3")) return new ArrayBuffer(8);
        throw new Error("404");
      },
      "/",
    );
    expect(player.playZap()).toBe(false);
    player.preload();
    player.preload();
    await flush();
    expect(requested).toHaveLength(ZAP_CANDIDATES.length + 3);
    expect(player.playZap()).toBe(true);
    expect(player.playScream()).toBe(true);
    expect(on.started).toHaveLength(2);

    const off = fakeAudio(false);
    const quiet = createSfxPlayer(off.audio, async () => new ArrayBuffer(8), "/");
    quiet.preload();
    await flush();
    expect(quiet.playZap()).toBe(false);
    expect(quiet.playScream()).toBe(false);
    expect(off.started).toHaveLength(0);
  });
});
