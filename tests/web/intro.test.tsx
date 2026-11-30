// @vitest-environment jsdom
// Intro buttons and intro line in both Village entries (task 22.1).
// **Validates: Requirements 7.5, 7.6, 7.7, 7.8, 7.9, 19.7**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import { parseRecording, type Recording } from "@core/recording";
import { DemoApp } from "../../src/demo/DemoApp";
import bundled from "../../src/demo/recording.json";
import { advancePlayer, startPlayer } from "../../src/demo/recordingPlayer";
import { VillageApp } from "../../src/web/ui/VillageApp";
import { FinishButton } from "../../src/web/ui/FinishButton";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { setReducedMotion } from "../../src/web/state/reducedMotion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const LINE = "For people building with AI agents who lose track of what the agent broke, what's unfinished and what's risky.";

let host: HTMLDivElement;
let root: Root;
let fetchCalls: number;
let prompts: number;
beforeEach(() => {
  fetchCalls = 0;
  prompts = 0;
  vi.stubGlobal("fetch", () => {
    fetchCalls++;
    return Promise.reject(new Error("network disabled in test"));
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  act(() => setReducedMotion(null));
  localStorage.clear();
});

const recording = (parseRecording(bundled) as { recording: Recording }).recording;
const firstWorld = advancePlayer(recording, startPlayer(), 0).world!;
/** Same composition as App in src/web/main.tsx, fed from the first world of the demo Recording. */
function LiveApp({ phase = firstWorld.phase }: { phase?: "cozy" | "cursed" }) {
  const views = { cozy: cozyView(firstWorld, "demo"), cursed: cursedView(firstWorld, "demo") };
  return createElement(
    VillageApp,
    { views, phase, jinxSeq: phase === "cursed" ? 1 : null, finished: false, onSendFirstPrompt: () => prompts++ },
    createElement(FinishButton, { canFinish: false, phase, finished: false }),
  );
}

const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null;
const welcome = () => host.querySelector<HTMLElement>('header[aria-label="Welcome"]');
const pressed = () => [...host.querySelectorAll('nav[aria-label="View controls"] button[aria-pressed="true"]')].map((b) => b.textContent);
const visible = (el: Element | null) => {
  if (!el) return false;
  for (let p: HTMLElement | null = el as HTMLElement; p; p = p.parentElement) if (p.style.display === "none") return false;
  return true;
};

const Live = () => createElement(LiveApp);
const Demo = () => createElement(DemoApp);
for (const [name, App] of [["live village", Live], ["demo", Demo]] as const) {
  describe(`Intro in the ${name}`, () => {
    it("shows the intro line word for word, then Skip ends it and Replay restarts it, without touching the Phase", async () => {
      await act(async () => root.render(createElement(App)));
      expect(firstWorld.phase).toBe("cozy");
      expect(host.querySelector('[data-testid="intro-line"]')?.textContent).toBe(LINE);
      const skip = button("Skip intro")!;
      expect(skip.className).toBe(UI_BUTTON_CLASS);
      expect(button("Replay intro")).toBeNull();
      const modeBefore = pressed();
      const header = welcome();
      expect(header?.style.animation).toContain("hc-intro-in");

      act(() => skip.click());
      expect(welcome()).toBeNull();
      expect(host.textContent).not.toContain(LINE);
      expect(button("Skip intro")).toBeNull();
      const replay = button("Replay intro")!;
      expect(replay.className).toBe(UI_BUTTON_CLASS);

      act(() => replay.click());
      expect(welcome()).not.toBeNull();
      // A fresh element: the animation plays from the start.
      expect(welcome()).not.toBe(header);
      expect(host.querySelector('[data-testid="intro-line"]')?.textContent).toBe(LINE);
      expect(button("Skip intro")).not.toBeNull();

      // Still cozy: same View_Mode, "Send first prompt" still offered (live), no signal or request sent.
      expect(pressed()).toEqual(modeBefore);
      if (name === "live village") expect(button("Send first prompt")).not.toBeNull();
      expect(prompts).toBe(0);
      expect(fetchCalls).toBe(0);
    });

    it("hides the intro buttons while directing", async () => {
      await act(async () => root.render(createElement(App)));
      expect(visible(button("Skip intro"))).toBe(true);
      act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true })));
      expect(visible(button("Skip intro"))).toBe(false);
      act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect(visible(button("Skip intro"))).toBe(true);
    });
  });
}

describe("Intro edge cases", () => {
  it("demo Restart brings a skipped intro back", async () => {
    await act(async () => root.render(createElement(DemoApp)));
    act(() => button("Skip intro")!.click());
    expect(welcome()).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Restart replay"]')!.click());
    expect(welcome()).not.toBeNull();
    expect(button("Skip intro")).not.toBeNull();
  });

  it("shows without animation under reduced motion and Skip still works", async () => {
    act(() => setReducedMotion(true));
    await act(async () => root.render(createElement(LiveApp)));
    expect(welcome()?.innerHTML).not.toContain("hc-intro-in");
    expect(welcome()?.style.animation).toBe("");
    act(() => button("Skip intro")!.click());
    expect(welcome()).toBeNull();
    act(() => button("Replay intro")!.click());
    expect(welcome()).not.toBeNull();
  });

  it("the curse ends the intro: no Skip or Replay once cursed", async () => {
    await act(async () => root.render(createElement(LiveApp)));
    expect(button("Skip intro")).not.toBeNull();
    await act(async () => root.render(createElement(LiveApp, { phase: "cursed" })));
    expect(button("Skip intro")).toBeNull();
    expect(button("Replay intro")).toBeNull();
    expect(host.textContent).not.toContain(LINE);
  });
});
