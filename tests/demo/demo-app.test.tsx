// @vitest-environment jsdom
// Demo App renders from its bundled Recording without any server API (task 18.3).
// **Validates: Requirements 19.1, 19.3, 19.4**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DemoApp } from "../../src/demo/DemoApp";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { syntheticSession } from "./synthetic-session";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const fetched: string[] = [];

beforeEach(() => {
  fetched.length = 0;
  vi.stubGlobal("fetch", (url: unknown) => {
    fetched.push(String(url));
    throw new Error("network disabled in test");
  });
  vi.stubGlobal("EventSource", function EventSource() {
    throw new Error("EventSource must not be used by the demo");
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
});

describe("DemoApp", () => {
  it("renders the cozy start with play, pause and restart, and no API calls", async () => {
    await act(async () => root.render(createElement(DemoApp)));
    for (const label of ["Play replay", "Pause replay", "Restart replay"]) {
      const b = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(b, label).not.toBeNull();
      expect(b!.className).toBe(UI_BUTTON_CLASS);
    }
    expect(host.querySelector('button[aria-label="Pause replay"]')!.hasAttribute("disabled")).toBe(false);
    expect(host.textContent).toContain("Cozy");
    expect(host.textContent).not.toContain("Send first prompt");
    expect(host.textContent).not.toContain("It is finished");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Pause replay"]')!.click());
    expect(host.querySelector('button[aria-label="Play replay"]')!.hasAttribute("disabled")).toBe(false);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Restart replay"]')!.click());
    expect(host.querySelector('[aria-label="Replay progress"]')!.textContent).toMatch(/^0:00 \/ \d+:\d\d$/);
    // Only the demo's own model asset may be requested.
    expect(fetched.every((u) => u.endsWith("models/kit.glb"))).toBe(true);
  });

  it("shows a clear error when the recording does not parse", async () => {
    await act(async () => root.render(createElement(DemoApp, { input: { frames: "nope" } })));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('invalid field "frames"');
  });
});
describe("DemoApp replay progress (task 23.8)", () => {
  it("shows 0:00 / total at the start, updates while playing, freezes on pause, resets on restart", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
    try {
      // The bundled recording is a single frame; use a 10-minute session.
      const input = syntheticSession({ files: 5, frames: 30, durationMs: 10 * 60_000, seed: 4 });
      await act(async () => root.render(createElement(DemoApp, { input })));
      const progress = () => host.querySelector('[aria-label="Replay progress"]')!.textContent;
      const total = progress()!.split(" / ")[1];
      expect(progress()).toBe(`0:00 / ${total}`);
      expect(total).not.toBe("0:00");
      await act(async () => vi.advanceTimersByTime(2100));
      expect(progress()).toBe(`0:02 / ${total}`);
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Pause replay"]')!.click());
      await act(async () => vi.advanceTimersByTime(3000));
      expect(progress()).toBe(`0:02 / ${total}`);
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Restart replay"]')!.click());
      expect(progress()).toBe(`0:00 / ${total}`);
    } finally {
      vi.useRealTimers();
    }
  });
});
