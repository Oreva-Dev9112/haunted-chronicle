// @vitest-environment jsdom
// Reduced_Motion setting (task 21.1): system default, persistence, storage failure, toggle, JINX fade.
// **Validates: Requirements 8.8, 8.13, 18.1, 18.2, 18.3, 18.4**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Toggles } from "../../src/web/ui/Toggles";
import { JinxOverlay } from "../../src/web/ui/JinxOverlay";
import { UI_BUTTON_CLASS } from "../../src/web/ui/theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const KEY = "haunted-chronicle:reduced-motion";
type Store = typeof import("../../src/web/state/reducedMotion");

function mockSystem(reduce: boolean): void {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes("reduce"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}
/** A fresh module instance, as on a page reload. */
async function loadStore(): Promise<Store> {
  vi.resetModules();
  return import("../../src/web/state/reducedMotion");
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Reduced_Motion store", () => {
  it("follows prefers-reduced-motion on first load when nothing is stored", async () => {
    mockSystem(true);
    expect((await loadStore()).getReducedMotion()).toBe(true);
    mockSystem(false);
    expect((await loadStore()).getReducedMotion()).toBe(false);
  });

  it("persists an explicit choice across a reload and wins over the system", async () => {
    mockSystem(true);
    const first = await loadStore();
    first.setReducedMotion(false);
    expect(localStorage.getItem(KEY)).toBe("off");
    expect((await loadStore()).getReducedMotion()).toBe(false);
    (await loadStore()).setReducedMotion(true);
    expect(localStorage.getItem(KEY)).toBe("on");
    mockSystem(false);
    expect((await loadStore()).getReducedMotion()).toBe(true);
    // null clears the stored choice and follows the system again.
    (await loadStore()).setReducedMotion(null);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect((await loadStore()).getReducedMotion()).toBe(false);
  });

  it("tolerates localStorage throwing on read and write", async () => {
    mockSystem(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    const store = await loadStore();
    expect(store.getReducedMotion()).toBe(true);
    expect(() => store.setReducedMotion(false)).not.toThrow();
    expect(store.getReducedMotion()).toBe(false);
  });
});

describe("Reduce motion toggle", () => {
  it("flips aria-pressed and the store at runtime", async () => {
    mockSystem(false);
    const store = await loadStore();
    const render = () =>
      root.render(createElement(Toggles, { mode: "cursed", phase: "cursed", onMode: () => {}, reducedMotion: store.getReducedMotion(), onReducedMotion: (on: boolean) => { store.setReducedMotion(on); render(); } }));
    act(render);
    act(() => host.querySelector<HTMLButtonElement>('button[aria-controls]')!.click());
    const button = host.querySelector<HTMLButtonElement>('[role="group"][aria-label="Settings"] button[aria-label="Reduce motion"]')!;
    expect(button.className).toBe(UI_BUTTON_CLASS);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(store.getReducedMotion()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe("on");
    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(store.getReducedMotion()).toBe(false);
  });
});

describe("JINX overlay with reduced motion", () => {
  it("renders a fade with no flash class or keyframe", () => {
    act(() => root.render(createElement(JinxOverlay, { reducedMotion: true, durationMs: 900 })));
    const html = host.innerHTML;
    expect(html).not.toMatch(/flash/i);
    expect(html).toContain("hc-jinx-fade");
  });

  it("uses the flash without reduced motion", () => {
    act(() => root.render(createElement(JinxOverlay, { reducedMotion: false, durationMs: 1600 })));
    expect(host.innerHTML).toContain("hc-jinx-flash");
  });
});
