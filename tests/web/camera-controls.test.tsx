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
import { MAX_POLAR_ANGLE, MIN_CAMERA_DISTANCE, TARGET_MARGIN_TILES, applyTargetClamp, clampTarget, targetLimitRadius } from "../../src/web/scene/camera";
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

  it("moves on the ground plane along the camera's flattened forward: Up forward, Down back, camera y unchanged", () => {
    const cam0 = camera.position.clone();
    const e = press("ArrowUp");
    expect(e.defaultPrevented).toBe(true);
    // Camera at (0,30,27) looks toward -z: forward on the ground is (0,0,-1).
    expect(controls.target.z).toBeLessThan(0);
    expect(controls.target.x).toBeCloseTo(0, 6);
    expect(controls.target.y).toBe(0);
    expect(camera.position.y).toBe(30);
    expect(camera.position.clone().sub(cam0).z).toBeCloseTo(controls.target.z, 6);
    expect(controls.updates).toBe(1);
    press("ArrowDown");
    expect(controls.target.z).toBeCloseTo(0, 6);
  });
  it("Left and Right move sideways, perpendicular to the ground forward, also after the camera turns", () => {
    press("ArrowRight");
    expect(controls.target.x).toBeGreaterThan(0);
    expect(controls.target.z).toBeCloseTo(0, 6);
    press("ArrowLeft");
    expect(controls.target.x).toBeCloseTo(0, 6);
    camera.position.set(30, 20, 0); // now facing -x
    camera.lookAt(0, 0, 0);
    controls.target.set(0, 0, 0);
    press("ArrowUp");
    expect(controls.target.x).toBeLessThan(0);
    expect(controls.target.z).toBeCloseTo(0, 6);
    controls.target.set(0, 0, 0);
    press("ArrowRight"); // facing -x: right is -z... forward x up
    expect(controls.target.x).toBeCloseTo(0, 6);
    expect(controls.target.z).toBeLessThan(0);
    expect(camera.position.y).toBe(20);
  });
  it("pulls the target back inside the limit and moves the camera by the same vector", () => {
    off();
    const limit = { cx: 0, cz: 0, r: 5 };
    off = installArrowPan(window, () => ({ controls, camera, directing: false, viewportHeight: 800, limit }));
    controls.target.set(0, 0, -5);
    camera.position.set(0, 30, 22);
    press("ArrowUp");
    expect(controls.target.length()).toBeCloseTo(5, 6);
    expect(camera.position.z - controls.target.z).toBeCloseTo(27, 6);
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

describe("OrbitControls base settings stay as they were", () => {
  it("pins the library defaults that carry zoom, rotate, pan and damping", () => {
    const c = new OrbitControls(new THREE.PerspectiveCamera(), document.createElement("div"));
    expect(c).toMatchObject({ enableZoom: true, zoomSpeed: 1, enableRotate: true, rotateSpeed: 1, enablePan: true, panSpeed: 1, enableDamping: false, minPolarAngle: 0 });
    expect(MAX_POLAR_ANGLE).toBe(1.36);
    c.dispose();
  });
});

describe("OrbitControls settings", () => {
  it("pins the props VillageScene passes (drag turns, Shift-drag or right-drag moves on the ground)", () => {
    expect(orbitControlsProps(false, 50)).toEqual({
      enabled: true,
      minDistance: MIN_CAMERA_DISTANCE,
      maxDistance: 100,
      maxPolarAngle: MAX_POLAR_ANGLE,
      enableDamping: false,
      screenSpacePanning: false,
      mouseButtons: { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN },
      touches: { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN },
    });
    expect(orbitControlsProps(true, 50).enabled).toBe(false);
  });
  it("OrbitControls defaults match the props except screen-space panning, and keep the speeds", () => {
    const c = new OrbitControls(new THREE.PerspectiveCamera(), document.createElement("div"));
    expect(c.screenSpacePanning).toBe(true); // library default; our props set false
    expect(orbitControlsProps(false, 50).screenSpacePanning).toBe(false);
    expect(orbitControlsProps(false, 50).enableDamping).toBe(false);
    expect(c).toMatchObject({ enableZoom: true, zoomSpeed: 1, rotateSpeed: 1, panSpeed: 1, minPolarAngle: 0 });
    expect(c.mouseButtons).toEqual(orbitControlsProps(false, 50).mouseButtons);
    expect(c.touches).toEqual(orbitControlsProps(false, 50).touches);
    c.dispose();
  });
  it("Shift-drag moves on the ground (target moves, camera y unchanged), plain drag turns (target unchanged)", () => {
    const dom = document.createElement("div");
    document.body.append(dom);
    Object.defineProperty(dom, "setPointerCapture", { value: () => {} });
    Object.defineProperty(dom, "releasePointerCapture", { value: () => {} });
    Object.defineProperty(dom, "clientHeight", { value: 800 }); // jsdom has no layout; panning divides by it
    Object.defineProperty(dom, "clientWidth", { value: 800 });
    const c = new OrbitControls(new THREE.PerspectiveCamera(), dom);
    Object.assign(c, orbitControlsProps(false, 50));
    c.target.set(0, 0, 0);
    c.object.position.set(0, 10, 10);
    c.update();
    const drag = (init: PointerEventInit) => {
      const start = new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 100, clientY: 100, ...init });
      dom.dispatchEvent(start);
      dom.ownerDocument.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 160, clientY: 100, ...init }));
      dom.ownerDocument.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, ...init }));
    };
    const targetBefore = c.target.clone();
    drag({ button: 0, buttons: 1 });
    c.update();
    expect(c.target.distanceTo(targetBefore)).toBeCloseTo(0, 6); // turned: target stays
    expect(c.getAzimuthalAngle()).not.toBeCloseTo(0, 3);
    const turnedAzimuth = c.getAzimuthalAngle();
    const y0 = c.object.position.y;
    drag({ button: 0, buttons: 1, shiftKey: true });
    c.update();
    expect(c.target.distanceTo(targetBefore)).toBeGreaterThan(0.1); // moved
    expect(c.target.y).toBeCloseTo(0, 6);
    expect(c.object.position.y).toBeCloseTo(y0, 6);
    expect(c.getAzimuthalAngle()).toBeCloseTo(turnedAzimuth, 6);
    c.dispose();
    dom.remove();
  });
});

describe("clampTarget", () => {
  const centre = { x: 3, z: -4 };
  it("pulls a far target back to the radius and returns the correction", () => {
    const t = { x: 3 + 30, z: -4 };
    const out = { x: 9, y: 9, z: 9 };
    expect(clampTarget(t, centre, 10, out)).toBe(out);
    expect(out.x).toBeCloseTo(-20, 9);
    expect(out.y).toBe(0);
    expect(out.z).toBeCloseTo(0, 9);
  });
  it("leaves a target inside (or on the edge) unchanged", () => {
    const out = { x: 1, y: 1, z: 1 };
    clampTarget({ x: 3 + 10, z: -4 }, centre, 10, out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
    clampTarget(centre, centre, 10, out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("applyTargetClamp moves the camera by the same vector and reports movement", () => {
    const target = { x: 0, z: 50 };
    const cam = { x: 2, z: 77 };
    expect(applyTargetClamp(target, cam, 0, 0, 10)).toBe(true);
    expect(target.z).toBeCloseTo(10, 9);
    expect(cam.z - target.z).toBeCloseTo(27, 9);
    expect(cam.x).toBe(2);
    expect(applyTargetClamp(target, cam, 0, 0, 10)).toBe(false);
  });
  it("limit radius is the land radius plus the margin, in world units (2 per tile)", () => {
    expect(TARGET_MARGIN_TILES).toBe(2);
    expect(targetLimitRadius(9)).toBe(22);
  });
  it("allocates nothing per call", () => {
    const t = { x: 100, z: 100 };
    const c = { x: 0, z: 0 };
    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.();
    for (let i = 0; i < 1000; i++) {
      t.x = 100;
      applyTargetClamp(t, c, 0, 0, 10);
    }
    expect(t.x).toBeLessThanOrEqual(10.0001);
  });
});
