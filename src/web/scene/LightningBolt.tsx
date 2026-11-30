import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { STORM_SEED, boltPath, lightningFrame, stormRandom } from "./weather";
import { stormElapsedMs } from "../state/storm";

/** Flat ribbon (two triangles per segment) along `points`, `width` wide, in the XY plane. */
export function ribbonPositions(points: readonly (readonly [number, number])[], width: number): Float32Array {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[i + 1]!;
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * width * 0.5, ny = (dx / len) * width * 0.5;
    out.push(ax - nx, ay - ny, 0, ax + nx, ay + ny, 0, bx + nx, by + ny, 0);
    out.push(ax - nx, ay - ny, 0, bx + nx, by + ny, 0, bx - nx, by - ny, 0);
  }
  return new Float32Array(out);
}

function boltGeometry(seed: number, index: number): THREE.BufferGeometry {
  const { trunk, branch } = boltPath(seed, index);
  const a = ribbonPositions(trunk, 0.018);
  const b = ribbonPositions(branch, 0.01);
  const all = new Float32Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(all, 3));
  return g;
}

/**
 * A jagged emissive bolt in the sky on the far side of the island from the camera, so it always
 * reads as behind the village. Bright enough (above 1, not tone mapped) for bloom to pick up, and
 * shown for BOLT_MS (fading over the last part). Hidden in reduced motion, cozy and finished (via `lightningFrame`).
 */
export function LightningBolt({ active, reduced, islandRadius }: { active: boolean; reduced: boolean; islandRadius: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const shown = useRef(-1);
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.5, 3.2), transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide }),
    [],
  );
  const dir = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => () => {
    material.dispose();
    mesh.current?.geometry.dispose();
  }, [material]);

  useFrame(({ camera }) => {
    const m = mesh.current;
    if (!m) return;
    const f = lightningFrame(STORM_SEED, stormElapsedMs(), active, reduced);
    m.visible = f.bolt > 0;
    if (!m.visible) return;
    material.opacity = f.bolt;
    if (f.strike !== shown.current) {
      shown.current = f.strike;
      m.geometry.dispose();
      m.geometry = boltGeometry(STORM_SEED, f.strike);
      // Far side of the island from the camera, offset sideways a little per strike.
      dir.set(-camera.position.x, 0, -camera.position.z);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
      dir.normalize();
      const side = (stormRandom(STORM_SEED, f.strike, 20) - 0.5) * 1.2;
      const r = Math.max(islandRadius, 4);
      const height = r * 1.6;
      m.position.set(dir.x * r * 2.1 - dir.z * side * r, height * 0.25, dir.z * r * 2.1 + dir.x * side * r);
      m.scale.set(height, height, 1);
      m.lookAt(camera.position.x, m.position.y, camera.position.z);
    }
  });
  return <mesh ref={mesh} name="lightning-bolt" visible={false} material={material} renderOrder={-1} frustumCulled={false} />;
}
