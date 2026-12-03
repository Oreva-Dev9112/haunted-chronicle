// Arrow keys move the camera on the ground plane (req 6.11, 6.12). OrbitControls' own key handler (`listenToKeyEvents`) does not
// look at focus, so it is not used: this handler gates first, then moves the orbit target and the camera by the
// same ground-plane vector (what a drag does) through the public API only. `CameraGuard` still runs each frame.
import * as THREE from "three";
import { isTypingTarget } from "./director";
import { applyTargetClamp } from "./camera";
import { endGlow } from "../state/focusGlow";

export const ARROW_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;
/** Screen travel per key press, converted to a ground step at the current camera distance (OrbitControls' default `keyPanSpeed`); holding the key repeats it. */
export const ARROW_PAN_PIXELS = 7;

type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "target">;

/** True when an arrow keydown should pan: an arrow key, no modifier, focus not in a field, not in Director_Mode. */
export function arrowPanAllowed(e: KeyLike, directing: boolean): boolean {
  if (directing) return false;
  if (!(ARROW_KEYS as readonly string[]).includes(e.key)) return false;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  return !isTypingTarget(e.target);
}

export interface PannableControls {
  target: THREE.Vector3;
  enabled: boolean;
  enablePan: boolean;
  update: () => unknown;
}

const forward = new THREE.Vector3();
const side = new THREE.Vector3();
const step = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Where the orbit target may go: a disc on the ground around (cx, cz). Optional for callers that do not clamp. */
export interface TargetLimit {
  cx: number;
  cz: number;
  r: number;
}

export function applyArrowPan(controls: PannableControls, camera: THREE.PerspectiveCamera, key: string, viewportHeight: number, limit?: TargetLimit): boolean {
  const dx = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
  const dz = key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0;
  return moveOnGround(controls, camera, dx * ARROW_PAN_PIXELS, dz * ARROW_PAN_PIXELS, viewportHeight, limit);
}

/**
 * The one ground move behind the arrow keys and the two-finger swipe (req 6.11, 6.12): moves camera and target together by
 * `rightPx` sideways and `forwardPx` forward, in screen pixels converted to ground units at the target's distance. Forward is
 * the camera's view direction flattened to y = 0, right is forward x up. Camera height never changes. With `limit`, the
 * target is then pulled back inside the disc and the camera moves by the same correction. Returns false when nothing moved.
 */
export function moveOnGround(controls: PannableControls, camera: THREE.PerspectiveCamera, rightPx: number, forwardPx: number, viewportHeight: number, limit?: TargetLimit): boolean {
  if (!controls.enabled || !controls.enablePan) return false;
  if (rightPx === 0 && forwardPx === 0) return false;
  camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() < 1e-12) {
    // Looking straight down: use the camera's up vector as "forward".
    camera.updateMatrix();
    forward.setFromMatrixColumn(camera.matrix, 1);
    forward.y = 0;
  }
  if (forward.lengthSq() < 1e-12) return false;
  forward.normalize();
  side.crossVectors(forward, UP);
  const dist = camera.position.distanceTo(controls.target);
  const perPixel = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(viewportHeight, 1);
  step.set(0, 0, 0).addScaledVector(forward, forwardPx * perPixel).addScaledVector(side, rightPx * perPixel);
  camera.position.add(step);
  controls.target.add(step);
  if (limit) applyTargetClamp(controls.target, camera.position, limit.cx, limit.cz, limit.r);
  controls.update();
  endGlow(); // a user pan moves the camera away (req 29.3)
  return true;
}

export type WheelKind = "zoom" | "pan";

/**
 * Tells a trackpad two-finger swipe from a zoom wheel event. Ctrl held (Mac trackpad pinch, or Ctrl+wheel) and line or page
 * `deltaMode` (mouse wheels) zoom. A sideways delta, a fractional `deltaY` or a small one (under 50 px) is a swipe. A whole
 * `deltaY` of 50 px or more is a mouse wheel notch. Zero on both axes is a (no-op) pan, so it does nothing harmful.
 */
export function classifyWheel(e: Pick<WheelEvent, "ctrlKey" | "deltaMode" | "deltaX" | "deltaY">): WheelKind {
  if (e.ctrlKey || e.deltaMode !== 0) return "zoom";
  if (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 50) return "pan";
  return "zoom";
}

/**
 * Registers the swipe handler in the capture phase on `host`, the controls' element or one of its ancestors. A swipe gets
 * preventDefault (no page scroll) and stopImmediatePropagation (OrbitControls never sees it, so no zoom), then moves on the
 * ground unless Director_Mode is active. Zoom events pass through untouched. Content follows the fingers: `deltaX` and `deltaY`
 * already carry the OS scroll direction (the view moves with positive deltas), so +deltaX moves the camera right and +deltaY back.
 * Only events that target `dom` are handled. Returns the cleanup.
 */
export function installSwipePan(
  host: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  dom: EventTarget,
  state: () => { controls: PannableControls | null; camera: THREE.PerspectiveCamera; directing: boolean; viewportHeight: number; limit?: TargetLimit },
): () => void {
  const onWheel = (e: Event) => {
    if (e.target !== dom) return;
    const ev = e as WheelEvent;
    if (classifyWheel(ev) !== "pan") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const s = state();
    if (!s.controls || s.directing) return;
    moveOnGround(s.controls, s.camera, ev.deltaX, -ev.deltaY, s.viewportHeight, s.limit);
  };
  host.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => host.removeEventListener("wheel", onWheel, { capture: true });
}

/** Listens for arrow keys on `win`; calls preventDefault (no page scroll) only when the camera panned. Returns the cleanup. */
export function installArrowPan(
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  state: () => { controls: PannableControls | null; camera: THREE.PerspectiveCamera; directing: boolean; viewportHeight: number; limit?: TargetLimit },
): () => void {
  const onKey = (e: Event) => {
    const ev = e as KeyboardEvent;
    const s = state();
    if (!s.controls || !arrowPanAllowed(ev, s.directing)) return;
    if (applyArrowPan(s.controls, s.camera, ev.key, s.viewportHeight, s.limit)) ev.preventDefault();
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}
