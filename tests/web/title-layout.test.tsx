// @vitest-environment jsdom
// Title placement next to the top-right button bar (task 17.10).
// **Validates: Requirements 7.1, 8.6**
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import type { WorldState } from "@core/types";
import { IntroOverlay, TITLE_CLASS } from "../../src/web/ui/IntroOverlay";
import { Toggles } from "../../src/web/ui/Toggles";
import { TOOLBAR_ID, titleLayout } from "../../src/web/state/titleLayout";
import { setDawn } from "../../src/web/state/dawnStore";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Approximate rendered widths: the cozy bar has "Send first prompt"; the cursed bar does not (settings sit in a menu).
const COZY_BAR = 480;
const CURSED_BAR = 330;
const WELCOME = 520;
const NEVERMERGE = 300;
const PROJECT = 300;

describe("titleLayout", () => {
  it("keeps the title on the top row only while it clears the bar", () => {
    const at = (w: number, title: number, bar: number) => titleLayout(w, title, bar);
    expect([1600, 1024, 768, 420].map((w) => at(w, WELCOME, COZY_BAR))).toEqual(["inline", "stacked", "stacked", "stacked"]);
    expect([1600, 1024, 768, 420].map((w) => at(w, NEVERMERGE, CURSED_BAR))).toEqual(["inline", "inline", "stacked", "stacked"]);
    expect([1600, 1024, 768, 420].map((w) => at(w, PROJECT, CURSED_BAR))).toEqual(["inline", "inline", "stacked", "stacked"]);
  });
  it("never overlaps: inline means the title's right edge is left of the bar", () => {
    for (let w = 320; w <= 2000; w += 7)
      for (const [title, bar] of [[WELCOME, COZY_BAR], [NEVERMERGE, CURSED_BAR], [PROJECT, CURSED_BAR]] as const)
        if (titleLayout(w, title, bar) === "inline") expect(w / 2 + title / 2).toBeLessThan(w - 12 - bar);
  });
});

function world(phase: "cozy" | "cursed", finished = false): WorldState {
  return { citizens: [], districts: [], phase, finished, chronicle: [], tombstones: [], castle: { dark: false }, jinxSeq: phase === "cursed" ? 1 : null } as unknown as WorldState;
}
/** jsdom has no layout: give elements the size a browser would measure. */
const rect = (width: number, bottom: number) => ({ width, bottom, top: 0, left: 0, right: width, height: bottom, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

let host: HTMLDivElement;
let root: Root;
const realProto = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  HTMLElement.prototype.getBoundingClientRect = realProto;
  act(() => setDawn(0));
});

describe("IntroOverlay placement", () => {
  const mount = (ws: WorldState, mode: "cozy" | "cursed", barW: number, titleW: number, vw: number) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: vw });
    // Widths apply from the first layout effect on, by element role.
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.id === TOOLBAR_ID) return rect(barW, 44);
      return rect(this.classList.contains(TITLE_CLASS) ? titleW : 0, 60);
    };
    const view = mode === "cozy" ? cozyView(ws, "haunted-chronicle") : cursedView(ws, "haunted-chronicle");
    act(() =>
      root.render(
        createElement("div", null, createElement(IntroOverlay, { view, phase: ws.phase }), createElement(Toggles, { mode, phase: ws.phase, onMode: () => {}, onSendFirstPrompt: () => {} })),
      ),
    );
    // A browser fires resize (or ResizeObserver) when the window or the title changes size.
    act(() => window.dispatchEvent(new Event("resize")));
    return host.querySelector("header")!;
  };

  it("stacks the Welcome title below the bar on narrow windows and keeps it on top on wide ones", () => {
    expect(mount(world("cozy"), "cozy", COZY_BAR, WELCOME, 1600).getAttribute("data-layout")).toBe("inline");
    expect(mount(world("cozy"), "cozy", COZY_BAR, WELCOME, 768).getAttribute("data-layout")).toBe("stacked");
  });

  it("re-measures on window resize, for Nevermerge and the finished project-name title", () => {
    const header = mount(world("cursed"), "cursed", CURSED_BAR, NEVERMERGE, 1600);
    expect(header.className).toBe(TITLE_CLASS);
    expect(header.textContent).toBe("Nevermerge");
    expect(header.getAttribute("data-layout")).toBe("inline");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 420 });
    act(() => window.dispatchEvent(new Event("resize")));
    expect(header.getAttribute("data-layout")).toBe("stacked");
    act(() => setDawn(1));
    const finished = mount(world("cursed", true), "cursed", CURSED_BAR, PROJECT, 420);
    expect(finished.textContent).toBe("haunted-chronicle");
    expect(finished.getAttribute("data-layout")).toBe("stacked");
  });

  it("publishes the bar's bottom edge as --hc-toolbar-bottom for the stacked title", () => {
    mount(world("cozy"), "cozy", COZY_BAR, WELCOME, 768);
    expect(document.documentElement.style.getPropertyValue("--hc-toolbar-bottom")).toBe("44px");
  });
});
