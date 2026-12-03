// @vitest-environment jsdom
// Unit tests for the Chronicle panel and camera focus (tasks 12.4, 17.10).
// **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.7, 15.8**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import type { ChronicleEntry, Tile, WorldState } from "@core/types";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { ChroniclePanel, HANDWRITTEN_FONT, MONO_FONT, evidenceLine } from "../../src/web/ui/ChroniclePanel";
import { focusCamera, focusTileFor, getFocusRequest } from "../../src/web/state/cameraFocus";
import { easeFocus, focusPose } from "../../src/web/scene/camera";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (seq: number, eventType: ChronicleEntry["eventType"], path: string, extra: Partial<ChronicleEntry["evidence"]> = {}): ChronicleEntry => ({
  seq,
  atMs: seq * 1000,
  eventType,
  text: `Entry ${seq}`,
  evidence: { path, ...extra },
  representedCount: 1,
});

function world(chronicle: ChronicleEntry[], jinxSeq: number | null): WorldState {
  return {
    phase: jinxSeq === null ? "cozy" : "cursed",
    jinxSeq,
    finished: false,
    citizens: [
      { path: "src/a.ts", seed: 1, name: "A", faceVariant: 0, houseModel: 0, houseColor: 0, districtId: "src", tile: { q: 2, r: 1 }, sick: false, hasGravestone: false },
    ],
    districts: [{ id: "src", citizenPaths: ["src/a.ts"], seedAnchor: { q: 2, r: 0 }, dark: false, sick: false, freed: false }],
    castle: { dark: false },
    tombstones: [{ path: "src/gone.ts", tile: { q: -3, r: 2 }, diedAtEventSeq: 7 }],
    chronicle,
  } as unknown as WorldState;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = (ws: WorldState, mode: "cozy" | "cursed", onFocus: (t: Tile) => void = () => {}) => {
  const view = mode === "cozy" ? cozyView(ws) : cursedView(ws);
  act(() => root.render(createElement(ChroniclePanel, { view, onFocus })));
};
const texts = () => [...host.querySelectorAll("[data-part=text]")].map((n) => n.textContent);

describe("ChroniclePanel", () => {
  const entries = [entry(2, "first_prompt", "src/a.ts"), entry(5, "secret_found", "src/a.ts", { line: 3, detail: "secret found" }), entry(7, "citizen_died", "src/gone.ts", { detail: "deleted" }), entry(1, "citizen_sick", "src/a.ts")];

  it("shows a parchment panel titled The Chronicle in the Cursed view, newest first, from the JINX on", () => {
    render(world(entries, 2), "cursed");
    expect(host.querySelector("aside")?.getAttribute("aria-label")).toBe("The Chronicle");
    expect(host.querySelector("h2")?.textContent).toBe("The Chronicle");
    expect(texts()).toEqual(["Entry 7", "Entry 5", "Entry 2"]);
  });

  it("shows no entries before the JINX and no panel at all in the Cozy view", () => {
    render(world(entries, null), "cursed");
    expect(texts()).toEqual([]);
    render(world(entries, 2), "cozy");
    expect(host.querySelector("aside")).toBeNull();
  });

  it("renders text in a handwritten font followed by a monospace Evidence_Line", () => {
    render(world(entries, 2), "cursed");
    const btn = host.querySelector("li button")!;
    const [text, evidence] = [...btn.children] as HTMLElement[];
    expect(text!.style.font).toContain("cursive");
    expect(evidence!.tagName).toBe("CODE");
    expect(evidence!.style.font).toContain("monospace");
    expect(HANDWRITTEN_FONT).not.toMatch(/url\(|https?:/);
    expect(MONO_FONT).not.toMatch(/url\(|https?:/);
    expect(evidenceLine(entries[1]!)).toBe("src/a.ts:3 · secret found");
  });

  it("shows a new entry on re-render without a reload", () => {
    render(world(entries.slice(0, 1), 2), "cursed");
    expect(texts()).toEqual(["Entry 2"]);
    render(world(entries, 2), "cursed");
    expect(texts()[0]).toBe("Entry 7");
  });

  it("focuses the house, or the Tombstone of a citizen_died entry", () => {
    const onFocus = vi.fn();
    render(world(entries, 2), "cursed", onFocus);
    const buttons = [...host.querySelectorAll("li button")] as HTMLButtonElement[];
    act(() => buttons[0]!.click());
    expect(onFocus).toHaveBeenLastCalledWith({ q: -3, r: 2 }, null);
    act(() => buttons[1]!.click());
    expect(onFocus).toHaveBeenLastCalledWith({ q: 2, r: 1 }, "src/a.ts");
  });
});

describe("ChroniclePanel tab (task 17.10)", () => {
  const toggle = () => host.querySelector<HTMLButtonElement>("[data-part=toggle]")!;
  const body = () => document.getElementById(toggle().getAttribute("aria-controls")!)!;
  const isOpen = () => toggle().getAttribute("aria-expanded") === "true" && !body().hidden;

  it("starts as a collapsed The Chronicle tab with no entries and opens on the first entry", () => {
    render(world([], 2), "cursed");
    expect(toggle().textContent).toBe("The Chronicle");
    expect(toggle().className).toBe(UI_BUTTON_CLASS);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(body().hidden).toBe(true);
    render(world([entry(2, "first_prompt", "src/a.ts")], 2), "cursed");
    expect(isOpen()).toBe(true);
    expect(texts()).toEqual(["Entry 2"]);
  });

  it("collapses and expands on click, and a later entry does not reopen it after a collapse", () => {
    render(world([entry(2, "first_prompt", "src/a.ts")], 2), "cursed");
    act(() => toggle().click());
    expect(isOpen()).toBe(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    render(world([entry(2, "first_prompt", "src/a.ts"), entry(5, "citizen_sick", "src/a.ts")], 2), "cursed");
    expect(isOpen()).toBe(false);
    act(() => toggle().click());
    expect(isOpen()).toBe(true);
    expect(texts()).toEqual(["Entry 5", "Entry 2"]);
  });

  it("keeps the same focusable button across toggles", () => {
    render(world([], 2), "cursed");
    const btn = toggle();
    btn.focus();
    act(() => btn.click());
    expect(toggle()).toBe(btn);
    expect(document.activeElement).toBe(btn);
    expect(isOpen()).toBe(true);
  });
});

describe("camera focus", () => {
  it("picks the house when the died path has been re-created, and nothing for an unknown path", () => {
    const view = { citizens: [{ path: "x.ts", tile: { q: 1, r: 1 } }], tombstones: [] } as never;
    expect(focusTileFor(entry(1, "citizen_died", "x.ts"), view)).toEqual({ q: 1, r: 1 });
    expect(focusTileFor(entry(1, "citizen_sick", "nope.ts"), view)).toBeNull();
  });

  it("issues a new request on every focus, even for the same tile", () => {
    focusCamera({ q: 1, r: 0 });
    const first = getFocusRequest()!;
    focusCamera({ q: 1, r: 0 });
    expect(getFocusRequest()!.id).toBe(first.id + 1);
  });

  it("keeps the viewing direction and sets the focus distance", () => {
    const pose = focusPose([0, 30, 27], [0, 0, 0], [5, 0, -2], 10);
    expect(pose.target).toEqual([5, 0, -2]);
    const d = pose.position.map((v, i) => v - pose.target[i]!);
    expect(Math.hypot(...d)).toBeCloseTo(10);
    expect(d[1]! / d[2]!).toBeCloseTo(30 / 27);
    expect([easeFocus(-1), easeFocus(0.5), easeFocus(2)]).toEqual([0, 0.5, 1]);
  });
});
