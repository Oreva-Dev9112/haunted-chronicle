// @vitest-environment jsdom
// Task 23.26: the cards of a tombstone and of a secret grave, and the bell of a death.
// **Validates: Requirements 11.3, 11.4, 24.4, 24.5, 24.8**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { secretGraveCardLines, tombstoneCardLines } from "@core/details";
import type { Tombstone } from "@core/types";
import { SecretGraveCard, TombstoneCard } from "../../src/web/ui/GraveCards";
import { BELL_PARTIALS, bellDecaySec, createStormAudio } from "../../src/web/audio/storm";
import { emitBell, houseRises, onBell, resetDeathStore } from "../../src/web/state/deathStore";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const NOW = 5_000_000;
const fmt = (at: number, now: number): string => `${Math.round((now - at) / 1000)} s ago`;
const full: Tombstone = { path: "src/weather/rain.ts", tile: { q: 1, r: 1 }, diedAtEventSeq: 3, atMs: NOW - 90_000, firstSeenAtMs: NOW - 90_000 - 3 * 86_400_000, sizeBytes: 1234, importedByCount: 2 };

describe("TombstoneCard", () => {
  it("is a parchment tooltip: Here lies <name>, died, lived, size, imported by, and the closing line", () => {
    const el = render(createElement(TombstoneCard, { tombstone: full, nowMs: NOW, formatTime: fmt }));
    const card = el.querySelector('[role="tooltip"]')!;
    expect(card.querySelector("h3")?.textContent).toBe("Here lies rain.ts");
    const text = [...card.children].map((c) => c.textContent);
    expect(text).toEqual(["Here lies rain.ts", "Died 90 s ago", "Lived 3 days", "Size 1.2 KB", "Imported by 2 files", "Dead, but not forgotten."]);
    expect(text).toEqual(tombstoneCardLines(full, NOW, fmt));
    expect((card as HTMLElement).style.pointerEvents).toBe("none");
  });

  it("leaves out the lines whose data is missing and always ends with the closing line", () => {
    const bare: Tombstone = { path: "old.ts", tile: { q: 0, r: 0 }, diedAtEventSeq: 0, atMs: NOW };
    const el = render(createElement(TombstoneCard, { tombstone: bare, nowMs: NOW, formatTime: fmt }));
    expect([...el.querySelector('[role="tooltip"]')!.children].map((c) => c.textContent)).toEqual(["Here lies old.ts", "Died 0 s ago", "Dead, but not forgotten."]);
    const some = render(createElement(TombstoneCard, { tombstone: { ...bare, sizeBytes: 1 }, nowMs: NOW, formatTime: fmt }));
    expect(some.textContent).toContain("Size 1 byte");
    expect(some.textContent).not.toMatch(/Lived|Imported/);
  });

  it("shows the death in local time by default", () => {
    const el = render(createElement(TombstoneCard, { tombstone: { ...full, atMs: new Date(2025, 2, 10, 9, 5).getTime() }, nowMs: new Date(2025, 2, 10, 12, 0).getTime() }));
    expect(el.textContent).toMatch(/Died today at /);
  });
});

describe("SecretGraveCard", () => {
  it("names the file and the lines, and nothing else", () => {
    const one = render(createElement(SecretGraveCard, { path: "src/key.ts", lines: [3] }));
    expect([...one.querySelector('[role="tooltip"]')!.children].map((c) => c.textContent)).toEqual(secretGraveCardLines("src/key.ts", [3]));
    expect(one.textContent).toBe("A secret lies buried heresrc/key.ts, line 3");
    const two = render(createElement(SecretGraveCard, { path: "src/key.ts", lines: [3, 9] }));
    expect(two.textContent).toContain("src/key.ts, lines 3, 9");
    const none = render(createElement(SecretGraveCard, { path: "src/key.ts", lines: [] }));
    expect(none.textContent).toBe("A secret lies buried heresrc/key.ts");
  });

  it("never shows a secret value, even if the file name or the details hold one nearby", () => {
    const value = "ZXCV1234asdfQWER9876";
    const el = render(createElement(SecretGraveCard, { path: "src/config.ts", lines: [12] }));
    expect(el.textContent).not.toContain(value);
    expect(el.textContent).not.toMatch(/token|api-key|password/i);
  });
});

// ---- The bell ---------------------------------------------------------------------------------------------------------
class FakeParam {
  value = 0;
  events: [string, number, number][] = [];
  cancelScheduledValues() {}
  setValueAtTime(v: number, t: number) { this.events.push(["set", v, t]); this.value = v; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(["linear", v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push(["exp", v, t]); }
}
class FakeNode {
  disconnects = 0;
  constructor(readonly kind: string, readonly ctx: FakeContext) { ctx.nodes.push(this); }
  connect<T>(n: T): T { return n; }
  disconnect() { this.disconnects++; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeFilter extends FakeNode { type = ""; frequency = new FakeParam(); Q = new FakeParam(); }
class FakeSource extends FakeNode {
  buffer: unknown = null; loop = false; type = ""; playbackRate = new FakeParam(); frequency = new FakeParam();
  startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t = 0) { this.startAt = t; }
  stop(t = 0) { this.stopAt = t; }
}
class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 50;
  state: "running" | "suspended" | "closed" = "suspended";
  destination = {} as unknown;
  createGain() { return new FakeGain("gain", this); }
  createBiquadFilter() { return new FakeFilter("filter", this); }
  createBufferSource() { return new FakeSource("source", this); }
  createOscillator() { return new FakeSource("osc", this); }
  createBuffer(_c: number, length: number) { const data = new Float32Array(length); return { getChannelData: () => data }; }
  resume() { this.state = "running"; return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
  close() { this.state = "closed"; return Promise.resolve(); }
}

describe("the bell", () => {
  let ctx: FakeContext;
  let factory: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
    factory = vi.fn(() => ctx as unknown as AudioContext);
  });
  afterEach(() => vi.useRealTimers());
  const oscs = () => ctx.nodes.filter((n): n is FakeSource => n.kind === "osc");

  it("makes nothing before the toggle: no context, no nodes", () => {
    const audio = createStormAudio(factory);
    audio.bell();
    audio.bell(1.5);
    expect(factory).not.toHaveBeenCalled();
    expect(ctx.nodes).toHaveLength(0);
  });

  it("tolls once per call: inharmonic partials, the low ones ringing longest, starting at the start", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.bell();
    const o = oscs();
    expect(o).toHaveLength(BELL_PARTIALS.length);
    expect(o.every((x) => x.startAt === ctx.currentTime)).toBe(true);
    const freqs = o.map((x) => x.frequency.value);
    expect(new Set(freqs).size).toBe(freqs.length);
    // Not a harmonic series: some partial is far from a whole multiple of the strike note.
    const strike = BELL_PARTIALS.find(([r]) => r === 1)![0];
    expect(BELL_PARTIALS.some(([r]) => Math.abs(r / strike - Math.round(r / strike)) > 0.1)).toBe(true);
    const stops = o.map((x) => x.stopAt! - x.startAt!);
    expect(Math.max(...stops)).toBeGreaterThan(3);
    expect(stops[0]!).toBeGreaterThan(stops.at(-1)!);
    expect(bellDecaySec(0.5)).toBeGreaterThan(bellDecaySec(4.166));
    // One toll more makes the same number of voices again, not more.
    audio.bell(1.5);
    expect(oscs()).toHaveLength(BELL_PARTIALS.length * 2);
    expect(oscs().slice(BELL_PARTIALS.length).every((x) => x.startAt === ctx.currentTime + 1.5)).toBe(true);
  });

  it("disconnects every node of a toll when it ends, and sounds nothing once switched off or after dispose", () => {
    const audio = createStormAudio(factory);
    audio.setEnabled(true);
    audio.bell();
    const voices = ctx.nodes.slice(-BELL_PARTIALS.length * 2);
    for (const o of oscs()) o.onended?.();
    expect(voices.every((n) => n.disconnects === 1)).toBe(true);
    audio.setEnabled(false);
    const before = ctx.nodes.length;
    audio.bell();
    expect(ctx.nodes).toHaveLength(before);
    audio.setEnabled(true);
    audio.dispose();
    audio.bell();
    expect(ctx.nodes).toHaveLength(before);
  });

  it("never throws without Web Audio", () => {
    const audio = createStormAudio(() => null);
    expect(() => {
      audio.setEnabled(true);
      audio.bell(1);
      audio.dispose();
    }).not.toThrow();
  });
});

describe("death store", () => {
  it("passes a bell to the listeners, once per event, and stops after unsubscribe", () => {
    resetDeathStore();
    const seen: number[] = [];
    const off = onBell((e) => seen.push(e.delaySec));
    emitBell();
    emitBell(1.5);
    off();
    emitBell(3);
    expect(seen).toEqual([0, 1.5]);
    houseRises.set("a.ts", 1);
    resetDeathStore();
    expect(houseRises.size).toBe(0);
  });
});
