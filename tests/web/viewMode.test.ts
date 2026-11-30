import { describe, expect, it } from "vitest";
import { resolveViewMode } from "../../src/web/state/viewMode";
import { cozyView, cursedView } from "@core/view";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { IntroOverlay } from "../../src/web/ui/IntroOverlay";
import type { WorldState } from "@core/types";

describe("view mode", () => {
  it("follows the phase until the user chooses", () => {
    expect(resolveViewMode(null, "cozy")).toBe("cozy");
    expect(resolveViewMode(null, "cursed")).toBe("cursed");
    expect(resolveViewMode("cursed", "cozy")).toBe("cursed");
  });
  it("shows the welcome only in the cozy view", () => {
    const ws = { citizens: [{}, {}], districts: [], phase: "cozy", chronicle: [], tombstones: [], castle: { dark: false }, jinxSeq: null } as unknown as WorldState;
    const html = renderToStaticMarkup(createElement(IntroOverlay, { view: cozyView(ws, "demo") }));
    expect(html).toContain("Welcome to demo");
    expect(html).toContain("2 files. 2 happy little lives.");
    expect(renderToStaticMarkup(createElement(IntroOverlay, { view: cursedView(ws, "demo") }))).toBe("");
  });
});
