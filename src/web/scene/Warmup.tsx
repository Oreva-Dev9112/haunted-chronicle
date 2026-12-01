import { useCallback, useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type * as THREE from "three";
import { WARMUP_AFTER_FRAMES, WARMUP_MOUNT_FRAMES, WARM_DONE, hiddenRenderables, warmupExpired, type WarmNode } from "./warmupPlan";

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
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  useEffect(() => {
    phase.current = "mount";
    frames.current = 0;
  }, [step]);
  const compileNow = useCallback(() => {
    phase.current = "compiling";
    const hidden = hiddenRenderables(scene as unknown as WarmNode) as unknown as THREE.Object3D[];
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
    void done.then(finish, finish);
  }, [gl, scene, camera]);
  useFrame(() => {
    if (step >= WARM_DONE || phase.current === "idle") return;
    if (warmupExpired(startedAt.current, performance.now())) {
      phase.current = "idle";
      onStepRef.current(WARM_DONE);
      return;
    }
    frames.current += 1;
    if (phase.current === "mount" && frames.current >= WARMUP_MOUNT_FRAMES) compileNow();
    else if (phase.current === "after" && frames.current >= WARMUP_AFTER_FRAMES) {
      phase.current = "idle";
      onStepRef.current(nextStep);
    }
  });
  return null;
}
