// @vitest-environment jsdom
// Component tests for the "It is finished" button and the lit village (task 17.2).
// **Validates: Requirements 13.1, 13.2, 13.3, 13.7**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { finishGate } from "@core/finished";
import { cursedView } from "@core/view";
import type { Snapshot, WorldState } from "@core/types";
import { FinishButton } from "../../src/web/ui/FinishButton";
import { FinishedBanner } from "../../src/web/ui/FinishedBanner";
import { IntroOverlay } from "../../src/web/ui/IntroOverlay";
import { setDawn } from "../../src/web/state/dawnStore";
import { stepDawn } from "../../src/web/state/dawn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Opts {
  phase?: "cozy" | "cursed";
  required?: boolean; // an unticked required task
  optional?: boolean; // an unticked optional task
  sick?: boolean;
  secret?: boolean;
  finished?: boolean;
}
function build(o: Opts): { snapshot: Snapshot; world: WorldState } {
  const tasks = [{ id: "a", done: true, optional: false }];
  if (o.required) tasks.push({ id: "b", done: false, optional: false });
  if (o.optional) tasks.push({ id: "c", done: false, optional: true });
  const snapshot = {
    tasks,
    secretFindings: o.secret ? [{ path: "a.ts", line: 1, pattern: "token" }] : [],
  } as unknown as Snapshot;
  const world = {
    phase: o.phase ?? "cursed",
    finished: o.finished ?? false,
    jinxSeq: 1,
    citizens: [{ sick: o.sick ?? false, districtId: "d", path: "a.ts" }],
    districts: [{ id: "d", citizenPaths: ["a.ts"], dark: true, sick: true, freed: false, seedAnchor: { q: 0, r: 0 } }],
    castle: { dark: true },
    tombstones: [],
    chronicle: [{ seq: 2, text: "The book is closed.", evidence: { path: "a.ts" } }],
  } as unknown as WorldState;
  return { snapshot, world };
}

let host: HTMLDivElement;
let root: Root;
const show = (o: Opts) => {
  const { snapshot, world } = build(o);
  act(() =>
    root.render(
      createElement("div", null,
        createElement(FinishButton, { canFinish: finishGate(snapshot, world).ok, phase: world.phase, finished: world.finished }),
        createElement(FinishedBanner, { finished: world.finished, reducedMotion: true }),
      ),
    ),
  );
};
const button = () => host.querySelector("button");

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  document.head.innerHTML = '<meta name="haunted-token" content="tok123">';
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("finish button visibility", () => {
  it.each([
    ["an unticked required task", { required: true }],
    ["a sick citizen", { sick: true }],
    ["a secret finding", { secret: true }],
    ["phase cozy", { phase: "cozy" as const }],
  ])("renders nothing with %s", (_n, o) => {
    show(o);
    expect(host.firstElementChild!.innerHTML).toBe("");
  });

  it("shows when clean and cursed, with label and aria-label", () => {
    show({});
    expect(button()!.textContent).toBe("It is finished");
    expect(button()!.getAttribute("aria-label")).toBe("It is finished");
  });

  it("is not hidden by an unticked optional task", () => {
    show({ optional: true });
    expect(button()).not.toBeNull();
  });
});

describe("finish click", () => {
  const click = async () => {
    await act(async () => {
      button()!.click();
    });
  };

  it("sends the token header on POST /api/finish", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", f);
    show({});
    await click();
    expect(f).toHaveBeenCalledWith("/api/finish", { method: "POST", headers: { "x-haunted-token": "tok123" } });
  });

  it("on 409 shows the message and hides the button", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409 }));
    show({});
    await click();
    expect(host.textContent).toContain("Something still haunts the village.");
    expect(button()).toBeNull();
  });

  it("on 403 and on network error shows a short message and keeps the button", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    show({});
    await click();
    expect(host.querySelector("[role=status]")!.textContent).toMatch(/village would not hear/);
    expect(button()).not.toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await click();
    expect(host.querySelector("[role=status]")!.textContent).toMatch(/village would not hear/);
  });

  it("disables the button while the request is in flight", async () => {
    let release!: (v: unknown) => void;
    const f = vi.fn().mockReturnValue(new Promise((r) => (release = r)));
    vi.stubGlobal("fetch", f);
    show({});
    await click();
    expect(button()!.disabled).toBe(true);
    await click();
    expect(f).toHaveBeenCalledTimes(1);
    await act(async () => release({ ok: true, status: 200 }));
    expect(button()!.disabled).toBe(false);
  });
});

describe("finished village", () => {
  it("shows the banner, removes the button, and lights every District", () => {
    show({ finished: true });
    expect(host.textContent).toBe("It is finished");
    expect(button()).toBeNull();
    const { world } = build({ finished: true });
    const view = cursedView(world);
    expect(view.districts.every((d) => !d.dark && !d.redGlow && d.lanterns && d.decor !== null)).toBe(true);
    expect(view.castle.dark).toBe(false);
    expect(view.citizens.every((c) => !c.redTint)).toBe(true);
    expect(view.chronicle!.length).toBe(1);
  });

  it("the not-finished cursed view still shows dark and red glow", () => {
    const view = cursedView(build({}).world);
    expect(view.districts[0]!.dark && view.districts[0]!.redGlow).toBe(true);
  });
});

describe("title at the finish", () => {
  const title = (finished: boolean) => {
    const view = cursedView(build({ finished }).world, "my-project");
    act(() => setDawn(stepDawn(0, finished ? 1 : 0, 0, true)));
    act(() => root.render(createElement(IntroOverlay, { view, phase: "cursed" })));
    return host.querySelector("header")!.textContent;
  };
  afterEach(() => act(() => setDawn(0)));

  it("shows the project name when finished and Nevermerge again when the flag clears", () => {
    expect(title(false)).toBe("Nevermerge");
    expect(title(true)).toBe("my-project");
    expect(title(false)).toBe("Nevermerge");
  });

  it("cross-fades in between", () => {
    const view = cursedView(build({ finished: true }).world, "my-project");
    act(() => setDawn(0.5));
    act(() => root.render(createElement(IntroOverlay, { view, phase: "cursed" })));
    expect(host.querySelector("header")!.textContent).toBe("Nevermerge" + "my-project");
  });
});
