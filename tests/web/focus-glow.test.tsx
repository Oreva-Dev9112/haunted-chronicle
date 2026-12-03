// @vitest-environment jsdom
// Chronicle focus glow: when it starts and ends, and that it adds no draw calls (task 33.3).
// **Validates: Requirements 29.1, 29.3, 29.4, 29.5, 29.6**
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import fc from "fast-check";
import * as THREE from "three";
import { cursedView } from "@core/view";
import type { ChronicleEntry, Tile, WorldState } from "@core/types";
import { ChroniclePanel } from "../../src/web/ui/ChroniclePanel";
import { focusCamera, focusCitizenPathFor } from "../../src/web/state/cameraFocus";
import { endGlow, getGlowStart, getGlowTarget, startGlow } from "../../src/web/state/focusGlow";
import { applyArrowPan, type PannableControls } from "../../src/web/scene/arrowPan";
import { drawGroups } from "../../src/web/scene/drawBudget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SRC = join(__dirname, "..", "..", "src");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const entry = (seq: number, eventType: ChronicleEntry["eventType"], path: string): ChronicleEntry => ({
  seq,
  atMs: seq * 1000,
  eventType,
  text: `Entry ${seq}`,
  evidence: { path },
  representedCount: 1,
});

function world(chronicle: ChronicleEntry[]): WorldState {
  return {
    phase: "cursed",
    jinxSeq: 1,
    finished: false,
    citizens: [{ path: "src/a.ts", seed: 1, name: "A", faceVariant: 0, houseModel: 0, houseColor: 0, districtId: "src", tile: { q: 2, r: 1 }, sick: false, hasGravestone: false }],
    districts: [{ id: "src", citizenPaths: ["src/a.ts"], seedAnchor: { q: 2, r: 0 }, dark: false, sick: false, freed: false }],
    castle: { dark: false },
    tombstones: [{ path: "src/gone.ts", tile: { q: -3, r: 2 }, diedAtEventSeq: 7 }],
    chronicle,
  } as unknown as WorldState;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  endGlow();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  endGlow();
});

describe("glow start (req 29.1)", () => {
  const entries = [entry(2, "citizen_sick", "src/a.ts"), entry(7, "citizen_died", "src/gone.ts"), entry(9, "citizen_sick", "src/missing.ts")];
  const view = cursedView(world(entries));

  it("a Chronicle entry on a house gives its path; a tombstone entry or unknown path gives none", () => {
    expect(focusCitizenPathFor(entries[0]!, view)).toBe("src/a.ts");
    expect(focusCitizenPathFor(entries[1]!, view)).toBeNull();
    expect(focusCitizenPathFor(entries[2]!, view)).toBeNull();
  });

  it("the panel passes the citizen path (or null) with the tile, and does not start the glow itself", () => {
    const calls: [Tile, string | null][] = [];
    act(() => root.render(createElement(ChroniclePanel, { view, onFocus: (t: Tile, p: string | null) => void calls.push([t, p]) })));
    const buttons = [...host.querySelectorAll("button")];
    const byText = (s: string) => buttons.find((b) => b.textContent?.includes(s))!;
    act(() => {
      byText("Entry 2").click();
      byText("Entry 7").click();
    });
    expect(calls.map((c) => c[1])).toEqual(["src/a.ts", null]);
    expect(getGlowTarget()).toBeNull();
  });

  it("hover on the panel and a plain camera focus (as an orb focus or click would cause) leave the glow off", () => {
    act(() => root.render(createElement(ChroniclePanel, { view, onFocus: () => {} })));
    const b = host.querySelector("button")!;
    act(() => {
      b.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      b.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    focusCamera({ q: 1, r: 1 });
    expect(getGlowTarget()).toBeNull();
  });

  it("only the Chronicle focus handler in VillageApp starts the glow; the scene, hover and orb code never do", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
      });
    const callers = walk(SRC).filter((f) => /\bstartGlow\(/.test(readFileSync(f, "utf8")) && !f.endsWith(join("state", "focusGlow.ts")));
    expect(callers.map((f) => f.slice(SRC.length + 1))).toEqual([join("web", "ui", "VillageApp.tsx")]);
    const app = read("web/ui/VillageApp.tsx");
    expect(app).toMatch(/onFocus=\{\(tile, path\) => \{[\s\S]*?focusCamera\(tile\);[\s\S]*?if \(path !== null\) startGlow\(path\);/);
  });

  it("startGlow records the target and start time; restarting resets the start", () => {
    startGlow("src/a.ts", 100);
    expect([getGlowTarget(), getGlowStart()]).toEqual(["src/a.ts", 100]);
    startGlow("src/a.ts", 900);
    expect(getGlowStart()).toBe(900);
  });
});

describe("glow end (req 29.3)", () => {
  it("selecting a citizen (including the glowing one) ends it: the scene's onSelect calls endGlow first", () => {
    const scene = read("web/scene/VillageScene.tsx");
    expect(scene).toMatch(/onSelect=\{\(p\) => \{\s*endGlow\(\);/);
  });

  it("a controls start event (drag, wheel, touch) ends it", () => {
    const src = read("web/scene/CameraFocus.tsx");
    expect(src).toMatch(/const stop = \(\) => \{[\s\S]*?endGlow\(\);[\s\S]*?\};\s*c\.addEventListener\("start", stop\)/);
  });

  it("an arrow-key pan that moves the camera ends it; a pan that moves nothing does not", () => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
    camera.position.set(0, 10, 10);
    const controls: PannableControls = { target: new THREE.Vector3(), enabled: true, enablePan: true, update: () => {} };
    camera.lookAt(controls.target);
    fc.assert(
      fc.property(fc.constantFrom("ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"), (key) => {
        startGlow("src/a.ts", 0);
        expect(applyArrowPan(controls, camera, key, 800)).toBe(true);
        expect(getGlowTarget()).toBeNull();
      }),
      { numRuns: 100 },
    );
    startGlow("src/a.ts", 0);
    expect(applyArrowPan(controls, camera, "KeyX", 800)).toBe(false);
    expect(getGlowTarget()).toBe("src/a.ts");
  });
});

describe("draw-call budget (req 29.6)", () => {
  it("the glow adds no draw group", () => {
    const view = cursedView(world([]));
    const names = drawGroups(view, () => 3).map((g) => g.name.toLowerCase());
    expect(names.some((n) => n.includes("glow"))).toBe(false);
  });

  it("the shader code adds no mesh or material: it only extends the existing toon body program with uniforms", () => {
    const citizen = read("web/scene/Citizen.tsx");
    const glowLines = citizen.split("\n").filter((l) => /glow/i.test(l) && !l.trim().startsWith("//") && !l.trim().startsWith("*"));
    expect(glowLines.length).toBeGreaterThan(0);
    for (const l of glowLines) expect(l).not.toMatch(/new THREE\.(Mesh|InstancedMesh|\w*Material|Sprite)|<mesh|<instancedMesh|<sprite/);
    expect(citizen).toContain('m.customProgramCacheKey = () => "toon-body"');
    expect(read("web/state/focusGlow.ts")).not.toMatch(/three|react/);
  });
});
