// Director_Mode (req 17): planned camera shots, letterbox bars, D to start, Escape to stop.
import { useEffect, useMemo, useRef } from "react";
import { pageNow } from "../../state/visibility";
import { useFrame, useThree } from "@react-three/fiber";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { directorFrame, directorShots, isDirectorStartKey, type Pose } from "../director";
import { orbKeepOutRadius } from "../camera";
import { newOrbShotRig, orbShotPose, orbShotStartMs, resetOrbShot } from "./orbShot";

/** Height of each letterbox bar, as a share of the window height. */
export const LETTERBOX_VH = 11;

/**
 * Camera rig inside the Canvas. While `active`, plays the shots built from the rendered view
 * (so each shot shows the current View_Mode, req 17.7), then calls `onDone`. When it stops,
 * for any reason, the camera position, orbit target and zoom from before the start come back.
 */
export function DirectorRig({
  active,
  view,
  fitDistance,
  controls,
  reducedMotion,
  onDone,
}: {
  active: boolean;
  view: VillageViewModel;
  fitDistance: number;
  controls: React.RefObject<OrbitControlsImpl | null>;
  reducedMotion: boolean;
  onDone: () => void;
}) {
  const camera = useThree((st) => st.camera);
  const shots = useMemo(() => directorShots(view, fitDistance), [view, fitDistance]);
  const run = useRef<{ startMs: number; from: Pose } | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  // The orb shot (task 23.27) follows the live orb; it is in the list only for the Cursed view that is not finished.
  const orbStart = useMemo(() => orbShotStartMs(shots), [shots]);
  const orbRig = useMemo(newOrbShotRig, []);

  useEffect(() => {
    const c = controls.current;
    if (!active || !c) return;
    const saved = { position: camera.position.clone(), target: c.target.clone(), zoom: camera.zoom };
    run.current = { startMs: pageNow(), from: { position: saved.position.toArray(), target: saved.target.toArray() } };
    resetOrbShot(orbRig, camera.position.x, camera.position.z);
    return () => {
      run.current = null;
      camera.position.copy(saved.position);
      c.target.copy(saved.target);
      camera.zoom = saved.zoom;
      (camera as THREE.PerspectiveCamera).updateProjectionMatrix?.();
      c.update();
    };
  }, [active, camera, controls, orbRig]);

  useFrame(({ clock }, dt) => {
    const r = run.current;
    const c = controls.current;
    if (!r || !c) return;
    const elapsed = pageNow() - r.startMs;
    const live = orbShotPose(orbRig, orbStart, elapsed, dt * 1000, reducedMotion, clock.elapsedTime * 1000, orbKeepOutRadius((camera as THREE.PerspectiveCamera).fov));
    const frame = directorFrame(shots, r.from, elapsed, reducedMotion, live);
    camera.position.set(...frame.pose.position);
    c.target.set(...frame.pose.target);
    c.update();
    if (frame.done) {
      run.current = null;
      doneRef.current();
    }
  });

  return null;
}

/** Black cinema bars at the top and bottom (req 17.3). Never take pointer events. */
export function Letterbox() {
  const bar = { position: "fixed", left: 0, right: 0, height: `${LETTERBOX_VH}vh`, background: "#000", pointerEvents: "none", zIndex: 50 } as const;
  return (
    <div data-testid="letterbox" aria-hidden="true">
      <div style={{ ...bar, top: 0 }} />
      <div style={{ ...bar, bottom: 0 }} />
    </div>
  );
}

/** D starts Director_Mode (not in form fields, not with modifiers); Escape stops it (req 17.5). */
export function useDirectorKeys(active: boolean, start: () => void, stop: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (active && e.key === "Escape") {
        e.preventDefault();
        stop();
      } else if (!active && isDirectorStartKey(e)) {
        e.preventDefault();
        start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, start, stop]);
}
