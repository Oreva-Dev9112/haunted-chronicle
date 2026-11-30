// @vitest-environment jsdom
// Settings disclosure in the top bar (task 22.3): live village composition and the demo.
// **Validates: Requirements 6.9, 18.1, 19.7**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import { parseRecording, type Recording } from "@core/recording";
import { DemoApp } from "../../src/demo/DemoApp";
import bundled from "../../src/demo/recording.json";
import { advancePlayer, startPlayer } from "../../src/demo/recordingPlayer";
import { VillageApp } from "../../src/web/ui/VillageApp";
import { Toggles } from "../../src/web/ui/Toggles";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { getReducedMotion, setReducedMotion } from "../../src/web/state/reducedMotion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("network disabled in test")));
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

/** Same composition as App in src/web/main.tsx, fed from the first world of the demo Recording. */
function LiveApp() {
  const recording = (parseRecording(bundled) as { recording: Recording }).recording;
  const world = advancePlayer(recording, startPlayer(), 0).world!;
  const views = { cozy: cozyView(world, "demo"), cursed: cursedView(world, "demo") };
  return createElement(VillageApp, { views, phase: world.phase, jinxSeq: world.jinxSeq, finished: world.finished, onSendFirstPrompt: () => {} });
}

const bar = () => host.querySelector<HTMLElement>('nav[aria-label="View controls"]')!;
const settingsButton = () => [...bar().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Settings")!;
const panel = () => document.getElementById(settingsButton().getAttribute("aria-controls")!)!;
/** Controls shown directly in the bar, outside the settings panel. */
const barLabels = () => [...bar().querySelectorAll<HTMLElement>("button, select")].filter((el) => !panel().contains(el)).map((el) => el.textContent);
const key = (target: Element, k: string) => act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));

for (const [name, App, bareLabels] of [
  ["live village", LiveApp, ["Cozy", "Cursed", "Director", "Send first prompt", "Settings"]],
  ["demo", DemoApp, ["Cozy", "Cursed", "Director", "Settings"]],
] as const) {
  describe(`Settings menu in the ${name}`, () => {
    it("keeps the main toggles in the bar and the settings behind one disclosure button", async () => {
      await act(async () => root.render(createElement(App)));
      expect(barLabels()).toEqual(bareLabels);
      const button = settingsButton();
      expect(button.className).toBe(UI_BUTTON_CLASS);
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(panel().getAttribute("aria-label")).toBe("Settings");
      expect(panel().hidden).toBe(true);
      for (const sel of ['select[aria-label="Render quality"]', 'button[aria-label="Sound off"]', 'button[aria-label="Reduce motion"]'])
        expect(panel().querySelector(sel), sel).not.toBeNull();

      act(() => button.click());
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(panel().hidden).toBe(false);
      expect(document.activeElement).toBe(panel().querySelector("select"));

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
      act(() => void panel().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      expect(settingsButton().getAttribute("aria-expanded")).toBe("true");
      act(() => void document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      expect(settingsButton().getAttribute("aria-expanded")).toBe("false");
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

describe("Toggles without settings", () => {
  it("omits the Settings button when no setting is passed, and leaves out missing items", () => {
    act(() => root.render(createElement(Toggles, { mode: "cozy", phase: "cursed", onMode: () => {} })));
    expect([...bar().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cozy", "Cursed"]);
    act(() => root.render(createElement(Toggles, { mode: "cozy", phase: "cursed", onMode: () => {}, onSound: () => {} })));
    act(() => settingsButton().click());
    expect([...panel().querySelectorAll("button, select")].map((el) => el.getAttribute("aria-label"))).toEqual(["Sound off"]);
    expect(document.activeElement).toBe(panel().querySelector("button"));
  });
});
