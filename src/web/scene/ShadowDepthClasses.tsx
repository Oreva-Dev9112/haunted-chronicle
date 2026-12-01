import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { RENDER_CLASS_COUNT, renderClassOf } from "./renderClasses";
/**
 * Gives every shadow-casting mesh a depth material of its own class (see renderClasses.ts), so the sun's
 * shadow pass does not switch programs for each object. Same settings as three's default depth material.
 * Looks for new or changed meshes twice a second. Renders nothing.
 */
export function ShadowDepthClasses() {
  const scene = useThree((s) => s.scene);
  const materials = useMemo(() => Array.from({ length: RENDER_CLASS_COUNT }, () => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })), []);
  const sync = useMemo(() => {
    const visit = (o: THREE.Object3D): void => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.castShadow) {
        const want = materials[renderClassOf(m as unknown as THREE.InstancedMesh)]!;
        // A mesh that brought its own depth material (vertex shaders that move the shape) keeps it.
        const own = m.customDepthMaterial;
        if (own === undefined || materials.includes(own as THREE.MeshDepthMaterial)) {
          if (own !== want) m.customDepthMaterial = want;
        }
      }
    };
    return () => scene.traverse(visit);
  }, [scene, materials]);
  useEffect(() => {
    sync();
    return () => {
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && materials.includes(m.customDepthMaterial as THREE.MeshDepthMaterial)) m.customDepthMaterial = undefined as unknown as THREE.Material;
      });
      for (const m of materials) m.dispose();
    };
  }, [scene, materials, sync]);
  const lastSlot = useRef(-1);
  useFrame(({ clock }) => {
    const slot = Math.floor(clock.elapsedTime * 2);
    if (lastSlot.current !== slot) {
      lastSlot.current = slot;
      sync();
    }
  });
  return null;
}
