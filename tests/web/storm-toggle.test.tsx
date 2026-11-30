// @vitest-environment jsdom
// Sound toggle and storm driver (task 17.7).
// **Validates: Requirements 7.10, 8.5**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Toggles } from "../../src/web/ui/Toggles";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";
import { resetStormClock, useStormDriver, type ThunderSink } from "../../src/web/state/storm";
import { STORM_SEED, strikeTimeMs } from "../../src/web/scene/weather";
import { createStormAudio } from "../../src/web/audio/storm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  resetStormClock();
});

describe("sound toggle", () => {
  it("renders off by default and flips aria-pressed and the label on click", () => {
    let sound = false;
    const render = () =>
      root.render(createElement(Toggles, { mode: "cursed", phase: "cursed", onMode: () => {}, onSendFirstPrompt: () => {}, sound, onSound: (on: boolean) => { sound = on; render(); } }));
    act(render);
    act(() => host.querySelector<HTMLButtonElement>('button[aria-controls]')!.click());
    const button = host.querySelector<HTMLButtonElement>('[role="group"][aria-label="Settings"] button[aria-label^="Sound"]')!;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Sound off");
    expect(button.className).toBe(UI_BUTTON_CLASS);
    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("Sound on");
    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("does not throw when sound is switched on without Web Audio", () => {
    const audio = createStormAudio();
    expect(() => audio.setEnabled(true)).not.toThrow();
  });
});

describe("storm driver", () => {
  function Driver({ active, sink }: { active: boolean; sink: ThunderSink }) {
    useStormDriver(active, sink);
    return null;
  }

  it("asks for thunder 1 s after each strike, only while the cursed view is active", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const thunder = vi.fn();
    act(() => root.render(createElement(Driver, { active: false, sink: { thunder } })));
    vi.advanceTimersByTime(60_000);
    expect(thunder).not.toHaveBeenCalled();
    act(() => root.render(createElement(Driver, { active: true, sink: { thunder } })));
    const first = strikeTimeMs(STORM_SEED, 0);
    vi.advanceTimersByTime(first - 10);
    expect(thunder).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(thunder).toHaveBeenCalledWith(STORM_SEED, 0, 1);
    vi.advanceTimersByTime(strikeTimeMs(STORM_SEED, 1) - first);
    expect(thunder).toHaveBeenCalledTimes(2);
    act(() => root.render(createElement(Driver, { active: false, sink: { thunder } })));
    vi.advanceTimersByTime(120_000);
    expect(thunder).toHaveBeenCalledTimes(2);
  });
});
