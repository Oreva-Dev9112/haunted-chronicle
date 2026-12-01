import { hyp } from "./hyp";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_TILE } from "@core/layout";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { tileToWorld } from "./tiles";

export const CROW_COUNT = 6;
export const CROW_MIN_CAMERA_DISTANCE = 7;

/** Small, high orbit around the Castle tower; the camera exclusion is applied by the renderer. */
export function crowOrbitPoint(index: number, elapsedSeconds: number, reducedMotion: boolean): [number, number, number] {
  const angle = index / CROW_COUNT * Math.PI * 2 + (reducedMotion ? 0 : elapsedSeconds * 0.22);
  const radius = 1.8 + (index % 2) * 0.28;
  return [Math.cos(angle) * radius, 5.2 + (index % 3) * 0.22, Math.sin(angle) * radius];
}

const GEOMETRY = (() => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
    -0.28, 0, 0, 0, 0.07, 0.04, -0.05, 0, -0.03,
    0.28, 0, 0, 0, 0.07, 0.04, 0.05, 0, -0.03,
  ]), 3));
  geometry.computeVertexNormals(); return geometry;
})();
const MATERIAL = new THREE.MeshBasicMaterial({ color: "#080b0b", side: THREE.DoubleSide });

export function CastleCrows({ view }: { view: VillageViewModel }) {
  const reduced = useReducedMotion(); const ref = useRef<THREE.InstancedMesh>(null); const [cx, cz] = tileToWorld(CASTLE_TILE);
  const work = useMemo(() => ({ matrix: new THREE.Matrix4(), quaternion: new THREE.Quaternion(), position: new THREE.Vector3(), scale: new THREE.Vector3(0.42, 0.42, 0.42), up: new THREE.Vector3(0, 1, 0) }), []);
  const place = (elapsed: number, camera?: THREE.Camera) => {
    const mesh = ref.current; if (!mesh) return;
    for (let index = 0; index < CROW_COUNT; index++) {
      const angle = index / CROW_COUNT * Math.PI * 2 + (reduced ? 0 : elapsed * 0.22);
      const radius = 1.8 + (index % 2) * 0.28;
      let x = cx + Math.cos(angle) * radius;
      let y = 5.2 + (index % 3) * 0.22;
      let z = cz + Math.sin(angle) * radius;
      if (camera) {
        const dx = x - camera.position.x; const dy = y - camera.position.y; const dz = z - camera.position.z;
        const distance = hyp(dx, dy, dz);
        if (distance < CROW_MIN_CAMERA_DISTANCE) {
          if (distance < 1e-6) y = camera.position.y + CROW_MIN_CAMERA_DISTANCE;
          else { const multiplier = CROW_MIN_CAMERA_DISTANCE / distance; x = camera.position.x + dx * multiplier; y = camera.position.y + dy * multiplier; z = camera.position.z + dz * multiplier; }
        }
      }
      work.position.set(x, y, z); work.quaternion.setFromAxisAngle(work.up, -angle);
      work.matrix.compose(work.position, work.quaternion, work.scale); mesh.setMatrixAt(index, work.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => place(0));
  useFrame(({ clock, camera }) => place(clock.elapsedTime, camera));
  if (!view.chronicler) return null;
  return <instancedMesh ref={ref} args={[GEOMETRY, MATERIAL, CROW_COUNT]} frustumCulled={false} renderOrder={4} />;
}
