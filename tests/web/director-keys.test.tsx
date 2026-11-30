// @vitest-environment jsdom
// Director_Mode keys and hidden UI in both Village entries (task 20.1).
// **Validates: Requirements 17.1, 17.3, 17.4, 17.5**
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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("network disabled in test")));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Same composition as App in src/web/main.tsx, fed from the first world of the demo Recording. */
function LiveApp() {
  const recording = (parseRecording(bundled) as { recording: Recording }).recording;
  const world = advancePlayer(recording, startPlayer(), 0).world!;
  const views = { cozy: cozyView(world, "demo"), cursed: cursedView(world, "demo") };
  return createElement(VillageApp, { views, phase: world.phase, jinxSeq: world.jinxSeq, finished: world.finished, onSendFirstPrompt: () => {} },
    createElement(FinishButton, { canFinish: false, phase: world.phase, finished: world.finished }));
}

const press = (key: string, target: EventTarget = window, init: KeyboardEventInit = {}) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });
const visible = (sel: string) => {
  const el = host.querySelector<HTMLElement>(sel);
  if (!el) return false;
  for (let p: HTMLElement | null = el; p; p = p.parentElement) if (p.style.display === "none") return false;
  return true;
};
const ui = ['nav[aria-label="View controls"]', 'button[aria-label="Zoom in"]', 'button[aria-label="Zoom out"]', "header.hc-title"];

for (const [name, App] of [["live village", LiveApp], ["demo", DemoApp]] as const) {
  describe(`Director_Mode in the ${name}`, () => {
    it("D starts it with letterbox bars and hidden UI; Escape stops it and restores the UI", async () => {
      await act(async () => root.render(createElement(App)));
      const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Director mode"]');
      expect(toggle?.className).toBe(UI_BUTTON_CLASS);
      for (const sel of ui) expect(visible(sel), sel).toBe(true);
      expect(host.querySelector('[data-testid="letterbox"]')).toBeNull();

      press("d", window, { ctrlKey: true });
      expect(host.querySelector('[data-testid="letterbox"]')).toBeNull();

      press("d");
      expect(host.querySelector('[data-testid="letterbox"]')).not.toBeNull();
      for (const sel of ui) expect(visible(sel), sel).toBe(false);
      if (name === "demo") expect(visible('nav[aria-label="Replay controls"]')).toBe(false);

      press("Escape");
      expect(host.querySelector('[data-testid="letterbox"]')).toBeNull();
      for (const sel of ui) expect(visible(sel), sel).toBe(true);

      // The toggle button starts it too.
      act(() => toggle!.click());
      expect(host.querySelector('[data-testid="letterbox"]')).not.toBeNull();
      press("Escape");
      expect(host.querySelector('[data-testid="letterbox"]')).toBeNull();
    });

    it("ignores D typed into a form field", async () => {
      await act(async () => root.render(createElement(App)));
      act(() => host.querySelector<HTMLButtonElement>('nav[aria-label="View controls"] button[aria-controls]')!.click());
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Render quality"]')!;
      press("d", select);
      expect(host.querySelector('[data-testid="letterbox"]')).toBeNull();
    });
  });
}
