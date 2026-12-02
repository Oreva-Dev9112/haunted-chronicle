// @vitest-environment jsdom
// Hover card and stats card (task 23.25), and the details message of the world feed.
// **Validates: Requirements 7.11, 7.13**
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { citizenDetails, encodeDetails } from "@core/details";
import type { Snapshot } from "@core/types";
import { cozyView, cursedView } from "@core/view";
import { deriveWorldState } from "@core/world";
import { worldMessage } from "../../src/server/http";
import { CitizenCard } from "../../src/web/ui/CitizenCard";
import { StatsCard } from "../../src/web/ui/StatsCard";
import { createWorldFeed } from "../../src/web/state/worldFeed";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const snapshot: Snapshot = {
  projectName: "p",
  files: ["a.ts", "b.ts", "key.ts"].map((path) => ({ path })),
  omittedFileCount: 0,
  importEdges: [{ from: "b.ts", to: "a.ts" }],
  tasks: [],
  testFailures: [{ testFile: "a.test.ts", message: "x", stackFrames: [{ path: "a.ts", line: 8 }] }],
  secretFindings: [{ path: "key.ts", line: 2, pattern: "api-key" }],
};
const world = {
  ...deriveWorldState(snapshot, null, { nowMs: 1 }).world,
  phase: "cursed" as const,
  jinxSeq: 0,
  tombstones: [{ path: "old.ts", tile: { q: 9, r: 9 }, diedAtEventSeq: 0, atMs: 1 }],
};
const details = citizenDetails(snapshot, world);

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});
function render(node: ReturnType<typeof createElement>): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe("StatsCard", () => {
  it("shows Graves in the Cursed view only", () => {
    const cursed = render(createElement(StatsCard, { view: cursedView(world, "p", details) }));
    expect(cursed.textContent).toContain("Graves: 2"); // old.ts and key.ts
    act(() => root!.unmount());
    host!.remove();
    const cozy = render(createElement(StatsCard, { view: cozyView(world, "p", details) }));
    expect(cozy.textContent).not.toMatch(/Graves|Freed|sick|secret/i);
    expect(cozy.textContent).toContain("Files: 3");
  });
});

describe("CitizenCard", () => {
  it("is a parchment tooltip with the citizen's name as its heading", () => {
    const view = cursedView(world, "p", details);
    const a = view.citizens.find((c) => c.path === "a.ts")!;
    const el = render(createElement(CitizenCard, { mode: "cursed", citizen: a, details: view.details["a.ts"] }));
    expect(el.querySelector('[role="tooltip"] h3')?.textContent).toBe(a.name);
    expect(el.textContent).toContain("Sick: failing test a.test.ts, line 8");
    expect(el.textContent).toContain("Imports 0 · Imported by 1");
  });

  it("says Healthy and nothing else in the Cozy view", () => {
    const view = cozyView(world, "p", details);
    const k = view.citizens.find((c) => c.path === "key.ts")!;
    const el = render(createElement(CitizenCard, { mode: "cozy", citizen: k, details: view.details["key.ts"] }));
    expect(el.textContent).toContain("Healthy");
    expect(el.textContent).not.toMatch(/secret|sick|buried/i);
  });
});

describe("details in the world message", () => {
  const sse = (extra?: unknown) => {
    const text = worldMessage("p", world, false, encodeDetails(details, world));
    const data = JSON.parse(text.split("data: ")[1]!);
    return JSON.stringify(extra === undefined ? data : { ...data, details: extra });
  };

  it("carries the details and the client reads them into both views", () => {
    const message = worldMessage("p", world, true, encodeDetails(details, world));
    expect(message).toContain('"details":');
    const next = createWorldFeed().accept(sse())!;
    expect(next.views.cursed.details["a.ts"]!.sick).toEqual({ kind: "source", testFile: "a.test.ts", line: 8 });
    expect(next.views.cursed.details["key.ts"]!.secretLines).toEqual([2]);
    expect(next.views.cozy.details["a.ts"]).toEqual({ imports: 0, importedBy: 1 });
  });

  it("shows cards without details when the shape is bad, and a message without details still works", () => {
    for (const bad of [{ nope: 1 }, [[0, 0]], "x", [[0, 0, ["q", "z"], []], [0, 0], [0, 0]]]) {
      const next = createWorldFeed().accept(sse(bad))!;
      expect(next.views.cursed.details).toEqual({});
    }
    expect(worldMessage("p", world, false)).not.toContain('"details"');
    const plain = JSON.parse(worldMessage("p", world).split("data: ")[1]!);
    expect(createWorldFeed().accept(JSON.stringify(plain))!.views.cursed.details).toEqual({});
  });

  it("sends nothing new when only the same details arrive again, and a new message when they change", () => {
    const feed = createWorldFeed();
    expect(feed.accept(sse())).not.toBeNull();
    expect(feed.accept(sse())).toBeNull();
    const changed = encodeDetails({ ...details, "a.ts": { ...details["a.ts"]!, importedBy: 5 } }, world);
    expect(feed.accept(sse(changed))).not.toBeNull();
  });
});
