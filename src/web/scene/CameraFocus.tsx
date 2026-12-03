import { useEffect, useRef, useSyncExternalStore } from "react";
import { pageNow } from "../state/visibility";
import { useFrame, useThree } from "@react-three/fiber";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { endGlow } from "../state/focusGlow";
import { getFocusRequest, subscribeFocus } from "../state/cameraFocus";
import { FOCUS_MS, easeFocus, focusPose } from "./camera";
import { tileToWorld } from "./tiles";

interface Glide {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  startMs: number;
}

/**
 * Moves the orbit camera to the latest focus request (a house or Tombstone tile).
 * Glides when motion is allowed; a single cut under Reduced_Motion. A user drag stops a glide.
 */
export function CameraFocus({ controls, reducedMotion }: { controls: React.RefObject<OrbitControlsImpl | null>; reducedMotion: boolean }) {
  const request = useSyncExternalStore(subscribeFocus, getFocusRequest, () => null);
  const camera = useThree((st) => st.camera);
  const glide = useRef<Glide | null>(null);
  const handled = useRef(0);

  useEffect(() => {
    const c = controls.current;
    if (!request || !c || handled.current === request.id) return;
    handled.current = request.id;
    const [x, z] = tileToWorld(request.tile);
    const pose = focusPose(camera.position.toArray(), c.target.toArray(), [x, 0, z]);
    const toPos = new THREE.Vector3(...pose.position);
    const toTarget = new THREE.Vector3(...pose.target);
    if (reducedMotion) {
      glide.current = null;
      c.target.copy(toTarget);
      camera.position.copy(toPos);
      c.update();
      return;
    }
    glide.current = { fromPos: camera.position.clone(), fromTarget: c.target.clone(), toPos, toTarget, startMs: pageNow() };
  }, [request, camera, controls, reducedMotion]);

  // A drag, pan or wheel by the user cancels the glide.
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const stop = () => {
      glide.current = null;
      endGlow(); // the user moved the camera away (req 29.3)
    };
    c.addEventListener("start", stop);
    return () => c.removeEventListener("start", stop);
  }, [controls, controls.current]);

  useFrame(() => {
    const g = glide.current;
    const c = controls.current;
    if (!g || !c) return;
    const t = (pageNow() - g.startMs) / FOCUS_MS;
    const k = easeFocus(t);
    camera.position.lerpVectors(g.fromPos, g.toPos, k);
    c.target.lerpVectors(g.fromTarget, g.toTarget, k);
    c.update();
    if (t >= 1) glide.current = null;
  });

  return null;
}
