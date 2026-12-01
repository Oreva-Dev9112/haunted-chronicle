// @vitest-environment jsdom
// Settings disclosure in the top bar (tasks 22.3, 23.10): live village composition and the demo.
// **Validates: Requirements 6.9, 8.14, 8.15, 18.1, 19.7**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import { parseRecording, type Recording } from "@core/recording";
import { DemoApp } from "../../src/demo/DemoApp";
import bundled from "../../src/demo/recording.json";
import { advancePlayer, startPlayer } from "../../src/demo/recordingPlayer";
import { LiveVillage } from "../../src/web/ui/LiveVillage";
import { Toggles } from "../../src/web/ui/Toggles";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { getReducedMotion, setReducedMotion } from "../../src/web/state/reducedMotion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let fetchCalls: string[];
beforeEach(() => {
  fetchCalls = [];
  vi.stubGlobal("fetch", (u: unknown) => {
    fetchCalls.push(String(u));
    return Promise.reject(new Error("network disabled in test"));
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  setReducedMotion(null);
  localStorage.clear();
});

const firstWorld = advancePlayer((parseRecording(bundled) as { recording: Recording }).recording, startPlayer(), 0).world!;
/** Same composition as LiveVillage in src/web/main.tsx, fed from the first world of the demo Recording. */
function LiveApp() {
  const views = { cozy: cozyView(firstWorld, "demo"), cursed: cursedView(firstWorld, "demo") };
  return createElement(LiveVillage, { views, phase: firstWorld.phase, jinxSeq: firstWorld.jinxSeq, finished: firstWorld.finished, canFinish: false });
}

const bar = () => host.querySelector<HTMLElement>('nav[aria-label="View controls"]')!;
const settingsButton = () => [...bar().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Settings")!;
const panel = () => document.getElementById(settingsButton().getAttribute("aria-controls")!)!;
/** Controls shown directly in the bar, outside the settings panel. */
const barLabels = () => [...bar().querySelectorAll<HTMLElement>("button, select")].filter((el) => !panel().contains(el)).map((el) => el.textContent);
const previewGroup = () => [...panel().querySelectorAll<HTMLElement>('[role="group"][aria-labelledby]')].find((g) => document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent === "Preview")!;
const previewButton = (label: "Cozy" | "Cursed") => [...previewGroup().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;
const key = (target: Element, k: string) => act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));

for (const [name, App] of [
  ["live village", LiveApp],
  ["demo", DemoApp],
] as const) {
  describe(`Settings menu in the ${name}`, () => {
    it("the bar holds exactly Director and Settings, and no Send first prompt anywhere", async () => {
      await act(async () => root.render(createElement(App)));
      expect(barLabels()).toEqual(["Director", "Settings"]);
      expect([...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Send first prompt")).toBe(false);
      expect(host.textContent).not.toContain("Send first prompt");
    });
    it("keeps the settings behind one disclosure button, Preview first", async () => {
      await act(async () => root.render(createElement(App)));
      const button = settingsButton();
      expect(button.className).toBe(UI_BUTTON_CLASS);
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(panel().getAttribute("aria-label")).toBe("Settings");
      expect(panel().hidden).toBe(true);
      for (const sel of ['select[aria-label="Render quality"]', 'button[aria-label="Sound off"]', 'button[aria-label="Reduce motion"]'])
        expect(panel().querySelector(sel), sel).not.toBeNull();

      const order = [...panel().querySelectorAll<HTMLElement>("button, select")].map((el) => el.getAttribute("aria-label") ?? el.textContent);
      expect(order).toEqual(["Cozy", "Cursed", "Render quality", "Sound off", "Reduce motion"]);
      expect(panel().firstElementChild).toBe(previewGroup());
      act(() => button.click());
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(panel().hidden).toBe(false);
      expect(document.activeElement).toBe(previewButton("Cozy"));

      act(() => button.click());
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });

    it("Escape closes and returns focus; an outside click closes", async () => {
      await act(async () => root.render(createElement(App)));
      act(() => settingsButton().click());
      key(panel().querySelector("select")!, "Escape");
      expect(settingsButton().getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(settingsButton());
      act(() => settingsButton().click());
      act(() => previewButton("Cursed").click());
      expect(settingsButton().getAttribute("aria-expanded")).toBe("true");
      key(previewButton("Cursed"), "Escape");
      expect(settingsButton().getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(settingsButton());

      act(() => settingsButton().click());
      act(() => void previewButton("Cozy").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      expect(settingsButton().getAttribute("aria-expanded")).toBe("true");
      act(() => void document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      expect(settingsButton().getAttribute("aria-expanded")).toBe("false");
    });

    it("Preview Cozy / Cursed switches View_Mode only, never the Phase or the world", async () => {
      const before = JSON.stringify(firstWorld);
      await act(async () => root.render(createElement(App)));
      expect(firstWorld.phase).toBe("cozy");
      act(() => settingsButton().click());
      expect(previewButton("Cozy").getAttribute("aria-pressed")).toBe("true");
      expect(host.textContent).toContain("Welcome to");
      act(() => previewButton("Cursed").click());
      expect(previewButton("Cursed").getAttribute("aria-pressed")).toBe("true");
      expect(previewButton("Cozy").getAttribute("aria-pressed")).toBe("false");
      // The Cursed_View preview: no welcome title, and no JINX (no "Nevermerge" title) because the Phase stays cozy.
      expect(host.textContent).not.toContain("Welcome to");
      expect(host.textContent).not.toContain("Nevermerge");
      act(() => previewButton("Cozy").click());
      expect(previewButton("Cozy").getAttribute("aria-pressed")).toBe("true");
      expect(host.textContent).toContain("Welcome to");
      // No prompt signal or other API request; the world object is untouched.
      expect(fetchCalls.filter((u) => u.includes("/api/"))).toEqual([]);
      expect(JSON.stringify(firstWorld)).toBe(before);
    });
    it("Sound and Reduce motion flip aria-pressed and their state from inside the menu", async () => {
      setReducedMotion(false);
      await act(async () => root.render(createElement(App)));
      act(() => settingsButton().click());
      const sound = panel().querySelector<HTMLButtonElement>('button[aria-label^="Sound"]')!;
      expect(sound.getAttribute("aria-pressed")).toBe("false");
      act(() => sound.click());
      expect(sound.getAttribute("aria-pressed")).toBe("true");
      expect(sound.getAttribute("aria-label")).toBe("Sound on");
      const reduce = panel().querySelector<HTMLButtonElement>('button[aria-label="Reduce motion"]')!;
      expect(reduce.getAttribute("aria-pressed")).toBe("false");
      act(() => reduce.click());
      expect(reduce.getAttribute("aria-pressed")).toBe("true");
      expect(getReducedMotion()).toBe(true);
      expect(settingsButton().getAttribute("aria-expanded")).toBe("true");
    });
  });
}

describe("Toggles with few settings", () => {
  it("always offers Preview in Settings, and leaves out settings that are not passed", () => {
    act(() => root.render(createElement(Toggles, { mode: "cozy", onMode: () => {} })));
    expect(barLabels()).toEqual(["Settings"]);
    expect([...panel().querySelectorAll("button, select")].map((el) => el.textContent)).toEqual(["Cozy", "Cursed"]);
    act(() => root.render(createElement(Toggles, { mode: "cozy", onMode: () => {}, onSound: () => {} })));
    act(() => settingsButton().click());
    expect([...panel().querySelectorAll("button, select")].map((el) => el.getAttribute("aria-label") ?? el.textContent)).toEqual(["Cozy", "Cursed", "Sound off"]);
    expect(document.activeElement).toBe(previewButton("Cozy"));
  });
});
describe("Settings quality line (task 23.20)", () => {
  const line = () => panel().querySelector('[role="status"]');
  it("shows the active tier and each adaptive step as a polite status, in addition to the select", () => {
    const labels = ["High", "High (SSAO off)", "High (no tilt-shift)", "High (reduced fog and rain)"];
    for (const label of labels) {
      act(() => root.render(createElement(Toggles, { mode: "cozy", onMode: () => {}, quality: "high", onQuality: () => {}, qualityLabel: label })));
      expect(line()?.textContent).toBe(`Quality: ${label}`);
      expect(line()?.getAttribute("aria-live")).toBe("polite");
      expect(panel().querySelector("select")).not.toBeNull();
    }
  });
  it("is absent without a quality switch", () => {
    act(() => root.render(createElement(Toggles, { mode: "cozy", onMode: () => {}, qualityLabel: "High" })));
    expect(line()).toBeNull();
  });
});
