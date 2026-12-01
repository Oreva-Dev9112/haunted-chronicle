import { useCallback, useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { WARMUP_AFTER_FRAMES, WARMUP_MOUNT_FRAMES, WARM_DONE, hiddenRenderables, standInsFor, warmupExpired, type WarmNode } from "./warmupPlan";

type Phase = "mount" | "compiling" | "after" | "idle";

/**
 * Drives one warm-up step (see warmupPlan.ts). Mount it inside the Canvas; `onStep` is called when the step has
 * mounted its content, compiled every material (hidden ones included) and rendered the post passes once.
 * A hard deadline ends the whole sequence, so a slow or failing compile cannot hold the loading overlay.
 */
export function WarmupDriver({ step, onStep, nextStep }: { step: number; onStep: (next: number) => void; nextStep: number }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const phase = useRef<Phase>("mount");
  const frames = useRef(0);
  const startedAt = useRef(performance.now());
  const standIns = useRef<THREE.Object3D[]>([]);
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  useEffect(() => {
    phase.current = "mount";
    frames.current = 0;
    return () => removeStandIns(standIns.current);
  }, [step]);
  const compileNow = useCallback(() => {
    phase.current = "compiling";
    const hidden = hiddenRenderables(scene as unknown as WarmNode) as unknown as THREE.Object3D[];
    addStandIns(scene, hidden, standIns.current);
    for (const o of hidden) o.visible = true;
    let done: Promise<unknown>;
    try {
      done = gl.compileAsync(scene, camera);
    } catch {
      done = Promise.resolve();
    }
    // Three collected the materials synchronously: hide the objects again before any frame draws them.
    for (const o of hidden) o.visible = false;
    const finish = () => {
      frames.current = 0;
      phase.current = "after";
    };
    // The stand-ins stay in the scene for the frames after the compile, so each pipeline is built by a real draw.
    void done.then(finish, finish);
  }, [gl, scene, camera]);
  useFrame(() => {
    if (step >= WARM_DONE || phase.current === "idle") return;
    if (warmupExpired(startedAt.current, performance.now())) {
      phase.current = "idle";
      removeStandIns(standIns.current);
      onStepRef.current(WARM_DONE);
      return;
    }
    frames.current += 1;
    if (phase.current === "mount" && frames.current >= WARMUP_MOUNT_FRAMES) compileNow();
    else if (phase.current === "after" && frames.current >= WARMUP_AFTER_FRAMES) {
      phase.current = "idle";
      removeStandIns(standIns.current);
      onStepRef.current(nextStep);
    }
  });
  return null;
}

/** Triangle with the attributes materials may ask for (uv, colour, normal); it is far too small to see. */
function tinyGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1e-4, 0, 0, 0, 1e-4, 0], 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  return g;
}
const STAND_IN = "warmup-stand-in";
/** Adds one stand-in per hidden effect material to the scene (never culled, named so the effects ignore them). */
function addStandIns(scene: THREE.Scene, hidden: readonly THREE.Object3D[], into: THREE.Object3D[]): void {
  removeStandIns(into);
  const geometry = tinyGeometry();
  for (const s of standInsFor(hidden as unknown as WarmNode[])) {
    const material = s.material as THREE.Material;
    let o: THREE.Object3D;
    if (s.kind === "points") o = new THREE.Points(geometry, material as THREE.PointsMaterial);
    else if (s.kind === "instanced") {
      const m = new THREE.InstancedMesh(geometry, material, 1);
      m.setMatrixAt(0, new THREE.Matrix4());
      if (s.colored) m.setColorAt(0, new THREE.Color(1, 1, 1));
      o = m;
    } else o = new THREE.Mesh(geometry, material);
    o.name = STAND_IN;
    o.frustumCulled = false;
    o.castShadow = false;
    o.receiveShadow = false;
    o.raycast = () => {};
    scene.add(o);
    into.push(o);
  }
}
function removeStandIns(list: THREE.Object3D[]): void {
  for (const o of list) o.removeFromParent();
  list.length = 0;
}
