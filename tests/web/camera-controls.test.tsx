// @vitest-environment jsdom
// Camera controls for trackpads (task 29): arrow-key pan, controls hint, controls left unchanged.
// **Validates: Requirements 6.10, 6.11, 6.12, 6.13**
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { OrbitControls } from "three-stdlib";
import { ARROW_KEYS, arrowPanAllowed, installArrowPan, type PannableControls } from "../../src/web/scene/arrowPan";
import { orbitControlsProps } from "../../src/web/scene/VillageScene";
import { MAX_POLAR_ANGLE, MIN_CAMERA_DISTANCE } from "../../src/web/scene/camera";
import { CONTROLS_HINT, ControlsHint, hintVisible } from "../../src/web/ui/ControlsHint";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const key = (k: string, target: unknown = null, mods: Partial<KeyboardEvent> = {}) =>
  ({ key: k, target, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods }) as Parameters<typeof arrowPanAllowed>[0];

describe("arrowPanAllowed", () => {
  it.each(ARROW_KEYS)("allows %s on the page", (k) => {
    expect(arrowPanAllowed(key(k), false)).toBe(true);
    expect(arrowPanAllowed(key(k, document.body), false)).toBe(true);
  });
  it("refuses in input, textarea, select and contenteditable", () => {
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    for (const el of [document.createElement("input"), document.createElement("textarea"), document.createElement("select"), editable]) {
      expect(arrowPanAllowed(key("ArrowLeft", el), false)).toBe(false);
    }
  });
  it("refuses with modifiers, in Director_Mode, and for other keys", () => {
    for (const m of ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const) expect(arrowPanAllowed(key("ArrowUp", null, { [m]: true }), false)).toBe(false);
    expect(arrowPanAllowed(key("ArrowUp"), true)).toBe(false);
    expect(arrowPanAllowed(key("d"), false)).toBe(false);
  });
});

describe("arrow keys on window", () => {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  let controls: PannableControls & { updates: number };
  let state = { directing: false };
  let off: () => void;
  beforeEach(() => {
    camera.position.set(0, 30, 27);
    camera.lookAt(0, 0, 0);
    controls = { target: new THREE.Vector3(), enabled: true, enablePan: true, updates: 0, update() { this.updates++; } };
    state = { directing: false };
    off = installArrowPan(window, () => ({ controls, camera, directing: state.directing, viewportHeight: 800 }));
  });
  afterEach(() => off());
  const press = (k: string, target: EventTarget = document.body) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e;
  };

  it("pans target and camera together, and prevents page scroll", () => {
    const cam0 = camera.position.clone();
    const e = press("ArrowRight");
    expect(e.defaultPrevented).toBe(true);
    expect(controls.target.x).toBeGreaterThan(0);
    expect(camera.position.clone().sub(cam0).x).toBeCloseTo(controls.target.x, 6);
    expect(controls.updates).toBe(1);
    press("ArrowLeft");
    expect(controls.target.x).toBeCloseTo(0, 6);
  });
  it("does nothing in a text field or during Director_Mode, and leaves the key alone", () => {
    const input = document.createElement("input");
    document.body.append(input);
    const e = press("ArrowLeft", input);
    input.remove();
    expect(e.defaultPrevented).toBe(false);
    state.directing = true;
    expect(press("ArrowUp").defaultPrevented).toBe(false);
    expect(controls.target.length()).toBe(0);
    expect(controls.updates).toBe(0);
  });
  it("does not pan when the controls are disabled", () => {
    controls.enabled = false;
    expect(press("ArrowDown").defaultPrevented).toBe(false);
    expect(controls.target.length()).toBe(0);
  });
});

describe("controls hint state", () => {
  const base = { hovering: false, focused: false, directing: false };
  it("is visible at 0 and 7.9 s, hidden from 8 s", () => {
    expect(hintVisible({ ...base, sinceLoadMs: 0 })).toBe(true);
    expect(hintVisible({ ...base, sinceLoadMs: 7900 })).toBe(true);
    expect(hintVisible({ ...base, sinceLoadMs: 8000 })).toBe(false);
  });
  it("returns on hover or focus, never in Director_Mode", () => {
    expect(hintVisible({ ...base, sinceLoadMs: 9000, hovering: true })).toBe(true);
    expect(hintVisible({ ...base, sinceLoadMs: 9000, focused: true })).toBe(true);
    expect(hintVisible({ ...base, sinceLoadMs: 0, directing: true })).toBe(false);
  });
});

describe("ControlsHint", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });
  const render = (props: { directing?: boolean; reducedMotion?: boolean } = {}) =>
    act(() => root.render(<ControlsHint directing={false} reducedMotion={false} lifted={false} {...props} />));
  const hint = () => host.querySelector<HTMLElement>('[data-testid="controls-hint"]');
  const button = () => host.querySelector<HTMLButtonElement>('button[aria-label="Camera controls"]')!;

  it("shows the exact text, fades after 8 s, and the ? button brings it back", () => {
    render();
    expect(hint()!.textContent).toBe("Drag to turn · Shift-drag to move · Scroll or pinch to zoom · Arrows to move");
    expect(CONTROLS_HINT).toBe(hint()!.textContent);
    act(() => void vi.advanceTimersByTime(7900));
    expect(hint()!.dataset.visible).toBe("true");
    act(() => void vi.advanceTimersByTime(100));
    expect(hint()!.dataset.visible).toBe("false");
    expect(hint()!.style.opacity).toBe("0");
    expect(hint()!.style.transition).toContain("opacity");
    act(() => void button().focus());
    expect(hint()!.dataset.visible).toBe("true");
    act(() => void button().blur());
    expect(hint()!.dataset.visible).toBe("false");
    act(() => void button().dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(hint()!.dataset.visible).toBe("true");
    act(() => void button().dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    expect(hint()!.dataset.visible).toBe("false");
  });
  it("does not block the scene: the hint ignores pointer events, only the button takes them", () => {
    render();
    expect(hint()!.style.pointerEvents).toBe("none");
    expect(button().style.pointerEvents).toBe("auto");
    expect((button().parentElement as HTMLElement).style.pointerEvents).toBe("none");
  });
  it("is gone in Director_Mode", () => {
    render({ directing: true });
    expect(hint()).toBeNull();
    expect(host.querySelector("button")).toBeNull();
  });
  it("has no fade animation under Reduced_Motion", () => {
    render({ reducedMotion: true });
    expect(hint()!.style.transition).toBe("none");
    act(() => void vi.advanceTimersByTime(8000));
    expect(hint()!.dataset.visible).toBe("false");
    expect(hint()!.style.transition).toBe("none");
  });
});

describe("OrbitControls settings stay as they were", () => {
  it("pins the props VillageScene passes", () => {
    expect(orbitControlsProps(false, 50)).toEqual({ enabled: true, minDistance: MIN_CAMERA_DISTANCE, maxDistance: 100, maxPolarAngle: MAX_POLAR_ANGLE });
    expect(orbitControlsProps(true, 50).enabled).toBe(false);
    expect(MAX_POLAR_ANGLE).toBe(1.36);
  });
  it("pins the library defaults that carry zoom, rotate, pan and damping", () => {
    const c = new OrbitControls(new THREE.PerspectiveCamera(), document.createElement("div"));
    expect(c).toMatchObject({
      enableZoom: true,
      zoomSpeed: 1,
      enableRotate: true,
      rotateSpeed: 1,
      enablePan: true,
      panSpeed: 1,
      screenSpacePanning: true,
      enableDamping: false,
      minPolarAngle: 0,
    });
    expect(c.mouseButtons).toEqual({ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN });
    expect(c.touches).toEqual({ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN });
    c.dispose();
  });
});
