import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { STORM_SEED, boltPath } from "./weather";
import { getStormFrame } from "../state/stormFx";
import { MAX_BOLTS } from "./strikes";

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
 * Jagged emissive bolts drawn from the shared storm frame (a pool of MAX_BOLTS meshes). A strike for a
 * newly sick house reaches the ground right beside that house; a random strike shows in the sky behind
 * the village. Bright enough (above 1, not tone mapped) for bloom to pick up, shown for BOLT_MS and
 * fading over the last part. The storm frame has no bolts in reduced motion, in Cozy and once finished.
 */
export function LightningBolt({ islandRadius }: { active?: boolean; reduced?: boolean; islandRadius: number }) {
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const shown = useRef<number[]>(Array.from({ length: MAX_BOLTS }, () => -1));
  const materials = useMemo(
    () => Array.from({ length: MAX_BOLTS }, () => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.5, 3.2), transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true })),
    [],
  );
  useEffect(() => () => {
    materials.forEach((m) => m.dispose());
    meshes.current.forEach((m) => m?.geometry.dispose());
  }, [materials]);

  useFrame(({ camera }) => {
    const frame = getStormFrame();
    for (let i = 0; i < MAX_BOLTS; i++) {
      const m = meshes.current[i];
      if (!m) continue;
      if (i >= frame.nBolts) {
        m.visible = false;
        shown.current[i] = -1;
        continue;
      }
      const b = frame.bolts[i]!;
      m.visible = true;
      materials[i]!.opacity = b.opacity;
      if (b.id !== shown.current[i]) {
        shown.current[i] = b.id;
        m.geometry.dispose();
        m.geometry = boltGeometry(STORM_SEED, b.id);
        const r = Math.max(islandRadius, 4);
        // A sick-house strike is a ground-reaching bolt; a random strike hangs in the sky behind the island.
        const height = b.near ? r * 0.9 : r * 1.6;
        m.position.set(b.x, b.near ? 0 : height * 0.25, b.z);
        m.scale.set(height, height, 1);
        m.lookAt(camera.position.x, m.position.y, camera.position.z);
      }
    }
  });
  return (
    <group name="lightning-bolts">
      {Array.from({ length: MAX_BOLTS }, (_, i) => (
        <mesh key={i} ref={(m) => { meshes.current[i] = m; }} name="lightning-bolt" visible={false} material={materials[i]!} renderOrder={-1} frustumCulled={false} />
      ))}
    </group>
  );
}
