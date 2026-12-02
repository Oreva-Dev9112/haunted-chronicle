// Arrow keys pan the camera (req 6.10, 6.13). OrbitControls' own key handler (`listenToKeyEvents`) does not
// look at focus, so it is not used: this handler gates first, then moves the orbit target and the camera by the
// same screen-space vector (what a Shift-drag does) through the public API only. `CameraGuard` still runs each frame.
import * as THREE from "three";
import { isTypingTarget } from "./director";

export const ARROW_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;
/** Pixels of screen travel per key press (OrbitControls' default `keyPanSpeed`); holding the key repeats it. */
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

const right = new THREE.Vector3();
const up = new THREE.Vector3();
const step = new THREE.Vector3();

/** Moves camera and target together by one key step. Returns false when nothing moved. */
export function applyArrowPan(controls: PannableControls, camera: THREE.PerspectiveCamera, key: string, viewportHeight: number): boolean {
  if (!controls.enabled || !controls.enablePan) return false;
  const dx = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
  const dy = key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0;
  if (dx === 0 && dy === 0) return false;
  camera.updateMatrix();
  right.setFromMatrixColumn(camera.matrix, 0);
  up.setFromMatrixColumn(camera.matrix, 1);
  const dist = camera.position.distanceTo(controls.target);
  const worldPerPixel = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(viewportHeight, 1);
  step.set(0, 0, 0).addScaledVector(right, dx * ARROW_PAN_PIXELS * worldPerPixel).addScaledVector(up, dy * ARROW_PAN_PIXELS * worldPerPixel);
  camera.position.add(step);
  controls.target.add(step);
  controls.update();
  return true;
}

/** Listens for arrow keys on `win`; calls preventDefault (no page scroll) only when the camera panned. Returns the cleanup. */
export function installArrowPan(
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  state: () => { controls: PannableControls | null; camera: THREE.PerspectiveCamera; directing: boolean; viewportHeight: number },
): () => void {
  const onKey = (e: Event) => {
    const ev = e as KeyboardEvent;
    const s = state();
    if (!s.controls || !arrowPanAllowed(ev, s.directing)) return;
    if (applyArrowPan(s.controls, s.camera, ev.key, s.viewportHeight)) ev.preventDefault();
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}
