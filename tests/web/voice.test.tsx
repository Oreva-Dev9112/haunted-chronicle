// @vitest-environment jsdom
// Task 30.6: the Chronicler's voice: player, gating, captions, files, click wiring, ring flare.
// Feature: haunted-chronicle, Voice: one line at a time, gated, captioned on the pinned card
// **Validates: Requirements 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.10**
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync, statSync } from "node:fs";
import fc from "fast-check";
import { VOICE_LINES, voiceGroupFor, voiceLineById, type VoiceLineId, type VoiceTarget } from "@core/voice";
import type { ViewMode } from "@core/view";
import type { CardCitizen } from "@core/details";
import { createVoicePlayer, voiceUrl } from "../../src/web/audio/voice";
import type { StormAudio } from "../../src/web/audio/storm";
import { captionFor, createVoiceClickHandler, getPlayingVoice, setPlayingVoice } from "../../src/web/state/voice";
import { CitizenCard } from "../../src/web/ui/CitizenCard";
import { SecretGraveCard, TombstoneCard } from "../../src/web/ui/GraveCards";
import { ringIntensity } from "../../src/web/scene/ChroniclerOrb";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDS = VOICE_LINES.map((l) => l.id);

// ---- Fakes: an audio host that records what plays ------------------------------------------------------------------
class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  started = 0;
  connect() {}
  disconnect() {}
  start() { this.started++; }
  stop() {}
}
function fakeAudio(enabled = true) {
  const sources: FakeSource[] = [];
  const ducked: boolean[] = [];
  const ctx = {
    createBufferSource: () => { const s = new FakeSource(); sources.push(s); return s; },
    decodeAudioData: async (d: ArrayBuffer) => ({ bytes: d.byteLength }),
  };
  const audio = {
    enabled,
    voiceHost: () => ({ ctx, out: {} }),
    setDucked: (d: boolean) => { ducked.push(d); },
  } as unknown as StormAudio;
  return { audio, sources, ducked };
}
async function loadedPlayer(enabled = true) {
  const f = fakeAudio(enabled);
  const requested: string[] = [];
  const player = createVoicePlayer(f.audio, async (url) => { requested.push(url); return new ArrayBuffer(8); }, "/");
  player.preload();
  await new Promise((r) => setTimeout(r, 0));
  return { ...f, player, requested };
}

afterEach(() => setPlayingVoice(null));

describe("voice files (27.1)", () => {
  it("has all eight mp3 files, non-empty, in public/audio/voice", () => {
    expect(IDS).toHaveLength(8);
    for (const id of IDS) {
      const stat = statSync(`public/audio/voice/${id}.mp3`);
      expect(stat.size, id).toBeGreaterThan(1000);
    }
  });

  it("preloads each file at its url and decodes all eight", async () => {
    const { requested, player } = await loadedPlayer();
    expect([...requested].sort()).toEqual(IDS.map((id) => voiceUrl(id, "/")).sort());
    expect(voiceUrl("sick-1", "/")).toBe("/audio/voice/sick-1.mp3");
    expect(player.play("sick-1")).toBe(true);
  });
});

describe("player: one line at a time (27.4)", () => {
  it("ignores play while a line plays, ducks the bed and restores it when the line ends", async () => {
    const { player, sources, ducked } = await loadedPlayer();
    expect(player.play("sick-1")).toBe(true);
    expect(player.playing).toBe("sick-1");
    expect(getPlayingVoice()).toBe("sick-1");
    expect(player.play("scared-2")).toBe(false);
    expect(player.play("sick-1")).toBe(false);
    expect(sources).toHaveLength(1);
    expect(ducked).toEqual([true]);
    sources[0]!.onended?.();
    expect(player.playing).toBeNull();
    expect(getPlayingVoice()).toBeNull();
    expect(ducked).toEqual([true, false]);
    expect(player.play("scared-2")).toBe(true);
    expect(sources).toHaveLength(2);
  });

  it("never overlaps for any sequence of play requests and line ends", async () => {
    const { player, sources } = await loadedPlayer();
    await fc.assert(
      fc.asyncProperty(fc.array(fc.oneof(fc.constantFrom<VoiceLineId>(...IDS), fc.constant("end" as const)), { maxLength: 40 }), async (ops) => {
        player.stop();
        const before = sources.length;
        let active = false;
        for (const op of ops) {
          if (op === "end") {
            sources.at(-1)?.onended?.();
            active = false;
          } else {
            const started = player.play(op);
            expect(started).toBe(!active);
            if (started) active = true;
            expect(player.playing !== null).toBe(active);
          }
        }
        expect(sources.length - before).toBeLessThanOrEqual(ops.length);
      }),
      { numRuns: 100 },
    );
  });

  it("does not play before the lines are decoded or while Sound is off", async () => {
    const early = fakeAudio();
    const p = createVoicePlayer(early.audio, async () => new ArrayBuffer(1), "/");
    expect(p.play("secret")).toBe(false);
    const off = await loadedPlayer(false);
    expect(off.player.play("secret")).toBe(false);
    expect(off.sources).toHaveLength(0);
  });
});

describe("click handler: selection and gating (27.2, 27.3, 27.5)", () => {
  const targets: VoiceTarget[] = [{ kind: "citizen", sick: true }, { kind: "citizen", sick: false }, { kind: "tombstone" }, { kind: "secretGrave" }];

  it("plays a line of the clicked target's group, never the group's previous line", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom(...targets), fc.double({ min: 0, max: 1, noNaN: true })), { minLength: 1, maxLength: 30 }), (clicks) => {
        const played: VoiceLineId[] = [];
        let r = 0;
        const handler = createVoiceClickHandler({ play: (id) => { played.push(id); return true; } }, () => ({ viewMode: "cursed", finished: false, soundOn: true }), () => r);
        const lastOf = new Map<string, VoiceLineId>();
        let i = 0;
        for (const [target, rr] of clicks) {
          r = rr;
          handler(target);
          const id = played[i++]!;
          const group = voiceGroupFor(target);
          expect(voiceLineById(id).group).toBe(group);
          if (lastOf.has(group) && group !== "tombstone" && group !== "secret") expect(id).not.toBe(lastOf.get(group));
          lastOf.set(group, id);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("is silent in Cozy, when Finished and with Sound off; plays in Cursed, unfinished, Sound on", () => {
    fc.assert(
      fc.property(fc.constantFrom<ViewMode>("cozy", "cursed"), fc.boolean(), fc.boolean(), fc.constantFrom(...targets), (viewMode, finished, soundOn, target) => {
        let plays = 0;
        const handler = createVoiceClickHandler({ play: () => { plays++; return true; } }, () => ({ viewMode, finished, soundOn }), () => 0.3);
        handler(target);
        expect(plays).toBe(viewMode === "cursed" && !finished && soundOn ? 1 : 0);
      }),
      { numRuns: 100 },
    );
  });

  it("does not remember a line the player refused, so a click during a line does not advance the no-repeat memory", () => {
    const refused: VoiceLineId[] = [];
    let accept = false;
    const handler = createVoiceClickHandler({ play: (id) => { refused.push(id); return accept; } }, () => ({ viewMode: "cursed", finished: false, soundOn: true }), () => 0);
    handler({ kind: "tombstone" });
    handler({ kind: "tombstone" });
    accept = true;
    handler({ kind: "citizen", sick: true });
    expect(refused.slice(0, 2)).toEqual(["tombstone", "tombstone"]);
    expect(refused[2]).toBe("sick-1");
  });
});

describe("captions (27.6)", () => {
  const expected: Record<VoiceLineId, string> = {
    "sick-1": "This one is mine.",
    "sick-2": "Mine… already mine.",
    "sick-3": "Listen… it burns.",
    "scared-1": "Soon…",
    "scared-2": "Not yet. Soon.",
    "scared-3": "I can wait.",
    tombstone: "Dead… but not forgotten.",
    secret: "I never say their names.",
  };
  const targetFor = (id: VoiceLineId): VoiceTarget => {
    const g = voiceLineById(id).group;
    return g === "sick" ? { kind: "citizen", sick: true } : g === "scared" ? { kind: "citizen", sick: false } : g === "tombstone" ? { kind: "tombstone" } : { kind: "secretGrave" };
  };

  it("gives the exact words of each of the eight files on a pinned card of the matching group", () => {
    for (const id of IDS) expect(captionFor(id, targetFor(id), true), id).toBe(expected[id]);
  });

  it("gives nothing for a hover card, no line, or a line of another group", () => {
    for (const id of IDS) {
      expect(captionFor(id, targetFor(id), false)).toBeNull();
      expect(captionFor(null, targetFor(id), true)).toBeNull();
    }
    expect(captionFor("sick-1", { kind: "citizen", sick: false }, true)).toBeNull();
    expect(captionFor("secret", { kind: "tombstone" }, true)).toBeNull();
  });

  let root: Root | undefined;
  let host: HTMLElement | undefined;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = undefined;
  });
  function render(node: ReturnType<typeof createElement>): HTMLElement {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(node));
    return host;
  }

  it("shows the caption in italic as The Chronicler: \"<words>\" on all three card kinds, and not without one", () => {
    const citizen: CardCitizen = { path: "a.ts", name: "Ada", redTint: true } as unknown as CardCitizen;
    for (const id of IDS) {
      const words = expected[id];
      const el = render(createElement(CitizenCard, { mode: "cursed", citizen, details: undefined, caption: words }));
      const cap = [...el.querySelectorAll("div")].find((d) => d.textContent === `The Chronicler: "${words}"`);
      expect(cap, id).toBeDefined();
      expect(cap!.style.fontStyle).toBe("italic");
      act(() => root!.unmount());
      host!.remove();
    }
    const plain = render(createElement(CitizenCard, { mode: "cursed", citizen, details: undefined }));
    expect(plain.textContent).not.toContain("The Chronicler");
    const grave = render(createElement(SecretGraveCard, { path: "k.ts", lines: [1], caption: expected.secret }));
    expect(grave.textContent).toContain(`The Chronicler: "I never say their names."`);
    const tomb = render(
      createElement(TombstoneCard, { tombstone: { path: "o.ts", tile: { q: 0, r: 0 }, diedAtEventSeq: 0, atMs: 1 }, nowMs: 2, formatTime: () => "x", caption: expected.tombstone }),
    );
    expect(tomb.textContent).toContain(`The Chronicler: "Dead… but not forgotten."`);
  });
});

describe("clicks still pin the card (27.10)", () => {
  it("selects first, then speaks, in the Citizen and Graveyard click handlers", () => {
    const citizen = readFileSync("src/web/scene/Citizen.tsx", "utf8");
    const body = citizen.slice(citizen.indexOf("const selectAndSpeak"));
    expect(body.indexOf("onSelect(c.path)")).toBeGreaterThan(-1);
    expect(body.indexOf("onSelect(c.path)")).toBeLessThan(body.indexOf("speakOnClick"));
    expect(citizen).not.toMatch(/if\s*\([^)]*voice[^)]*\)\s*return;\s*onSelect/i);

    const yard = readFileSync("src/web/scene/Graveyard.tsx", "utf8");
    const click = yard.slice(yard.indexOf("const onClick"));
    expect(click.indexOf("setSelected(pinned ? null : p)")).toBeGreaterThan(-1);
    expect(click.indexOf("setSelected(pinned ? null : p)")).toBeLessThan(click.indexOf("speakOnClick"));
  });

  it("a silent click (gated off) does nothing and does not throw, so pinning is unaffected", () => {
    const handler = createVoiceClickHandler({ play: () => { throw new Error("must not play"); } }, () => ({ viewMode: "cozy", finished: false, soundOn: true }), Math.random);
    expect(() => handler({ kind: "citizen", sick: true })).not.toThrow();
  });
});

describe("ring flare (27.7)", () => {
  it("flares while speaking, and stays constant under Reduced_Motion", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (t) => {
        expect(ringIntensity(t, true, true)).toBe(ringIntensity(0, true, false));
        expect(ringIntensity(t, true, true)).toBe(ringIntensity(t + 1, true, true));
        expect(ringIntensity(t, false, true)).toBeGreaterThan(2.3);
        expect(ringIntensity(t, false, true)).toBeGreaterThan(ringIntensity(t, false, false));
      }),
      { numRuns: 100 },
    );
  });
});
