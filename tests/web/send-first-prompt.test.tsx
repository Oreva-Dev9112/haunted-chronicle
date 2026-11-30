// @vitest-environment jsdom
// "Send first prompt" shows only without the Kiro hook, and never in the Demo (task 23.6).
// **Validates: Requirements 7.3, 8.1, 19.7**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import { parseRecording, type Recording } from "@core/recording";
import { DemoApp } from "../../src/demo/DemoApp";
import bundled from "../../src/demo/recording.json";
import { advancePlayer, startPlayer } from "../../src/demo/recordingPlayer";
import { LiveVillage } from "../../src/web/ui/LiveVillage";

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
  localStorage.clear();
});

const recording = (parseRecording(bundled) as { recording: Recording }).recording;
const world = advancePlayer(recording, startPlayer(), 0).world!;
const views = { cozy: cozyView(world, "demo"), cursed: cursedView(world, "demo") };
const sendButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Send first prompt") ?? null;

describe("Send first prompt", () => {
  it("renders in the live village while cozy only when the hook is not installed", async () => {
    expect(world.phase).toBe("cozy");
    let sent = 0;
    const live = (hookInstalled: boolean) =>
      createElement(LiveVillage, { views, phase: "cozy", jinxSeq: null, finished: false, canFinish: false, hookInstalled, onSendFirstPrompt: () => sent++ });
    await act(async () => root.render(live(false)));
    act(() => sendButton()!.click());
    expect(sent).toBe(1);
    await act(async () => root.render(live(true)));
    expect(sendButton()).toBeNull();
  });

  it("never renders in the Demo", async () => {
    await act(async () => root.render(createElement(DemoApp)));
    expect(sendButton()).toBeNull();
  });
});
