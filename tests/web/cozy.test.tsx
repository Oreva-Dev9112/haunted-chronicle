// @vitest-environment jsdom
// Component tests for the cozy flow (task 7.10).
// **Validates: Requirements 7.1, 8.14, 8.15, 8.10**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cozyView, cursedView } from "@core/view";
import type { WorldState } from "@core/types";
import { IntroOverlay } from "../../src/web/ui/IntroOverlay";
import { Toggles } from "../../src/web/ui/Toggles";
import { useViewMode } from "../../src/web/state/viewMode";
import { useJinxReveal } from "../../src/web/state/jinx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function world(files: number, phase: "cozy" | "cursed", jinxSeq: number | null): WorldState {
  return {
    citizens: Array.from({ length: files }, () => ({})),
    districts: [],
    phase,
    chronicle: [],
    tombstones: [],
    castle: { dark: false },
    jinxSeq,
  } as unknown as WorldState;
}

/** Same composition as App in src/web/main.tsx, without the WebGL scene. */
function Harness({ ws, name }: { ws: WorldState; name: string }) {
  const views = { cozy: cozyView(ws, name), cursed: cursedView(ws, name) };
  const { mode, setMode } = useViewMode(ws.phase);
  const reveal = useJinxReveal(true, ws.jinxSeq, true, () => setMode("cursed"));
  const view = reveal.swapped ? views[mode] : views.cozy;
  return createElement(
    "div",
    null,
    createElement("output", { "data-testid": "mode" }, view.mode),
    createElement("output", { "data-testid": "phase" }, ws.phase),
    createElement("output", { "data-testid": "files" }, String(ws.citizens.length)),
    createElement(IntroOverlay, { view, phase: ws.phase }),
    createElement(Toggles, { mode, onMode: setMode }),
  );
}

let host: HTMLDivElement;
let root: Root;
const render = (ws: WorldState) => act(() => root.render(createElement(Harness, { ws, name: "demo" })));
const text = (id: string) => host.querySelector(`[data-testid=${id}]`)!.textContent;
/** Opens Settings and picks a View_Mode in its "Preview" group. */
const preview = (label: "Cozy" | "Cursed") =>
  act(() => {
    host.querySelector<HTMLButtonElement>("button[aria-controls]")!.click();
    const group = [...host.querySelectorAll('[role="group"][aria-labelledby]')].find((g) => g.textContent?.startsWith("Preview"))!;
    [...group.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
  });

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("cozy flow", () => {
  it("shows the welcome title and subtitle (7.1)", () => {
    render(world(3, "cozy", null));
    expect(host.querySelector("h1")!.textContent).toBe("Welcome to demo");
    expect(host.textContent).toContain("3 files. 3 happy little lives.");
  });

  it("previewing Cursed during cozy changes the view but not Phase or world (8.14)", () => {
    render(world(3, "cozy", null));
    preview("Cursed");
    expect(text("mode")).toBe("cursed");
    expect(text("phase")).toBe("cozy");
    expect(text("files")).toBe("3");
    expect(host.textContent).not.toContain("Welcome to");
    expect(host.textContent).not.toContain("Nevermerge");
  });

  it("choosing Cozy during cursed changes the view but not Phase or world (8.15)", () => {
    render(world(2, "cursed", 4));
    expect(text("mode")).toBe("cursed");
    preview("Cozy");
    expect(text("mode")).toBe("cozy");
    expect(text("phase")).toBe("cursed");
    expect(text("files")).toBe("2");
  });

  it("swaps to cursedView of the current state when jinxSeq goes null to a number (8.10)", () => {
    render(world(3, "cozy", null));
    expect(text("mode")).toBe("cozy");
    // The curse arrives together with a newer world; history is not replayed.
    render(world(5, "cursed", 7));
    expect(text("mode")).toBe("cozy"); // cozy projection until the swap
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(text("mode")).toBe("cursed");
    expect(text("files")).toBe("5");
    expect(host.querySelector("h1")!.textContent).toBe("Nevermerge");
  });

  it("does not replay the Reveal when the page loads already cursed", () => {
    render(world(3, "cursed", 7));
    expect(text("mode")).toBe("cursed");
  });
});
