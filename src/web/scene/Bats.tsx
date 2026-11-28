import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_TILE, hexDistance } from "@core/layout";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";

export interface BatParams {
  count: number;
  /** Angular speed in radians per second. */
  speed: number;
  /** Wing flaps per second. */
  flapHz: number;
  scale: number;
}

export const NORMAL_BATS: BatParams = { count: 9, speed: 0.5, flapHz: 6, scale: 1 };
export const REDUCED_BATS: BatParams = { count: 4, speed: 0.15, flapHz: 2, scale: 0.7 };

export function batParams(reducedMotion: boolean): BatParams {
  return reducedMotion ? REDUCED_BATS : NORMAL_BATS;
}

const WING = (() => {
  const g = new THREE.BufferGeometry();
  // One wing, pointing along +x; mirrored for the other side.
  const v = new Float32Array([0, 0, -0.12, 0.7, 0.05, -0.22, 0.55, 0, 0.18]);
  g.setAttribute("position", new THREE.BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
})();
const MATERIAL = new THREE.MeshBasicMaterial({ color: "#150d1c", side: THREE.DoubleSide });

function Bat({ index, params, radius }: { index: number; params: BatParams; radius: number }) {
  const body = useRef<THREE.Group>(null);
  const left = useRef<THREE.Mesh>(null);
  const right = useRef<THREE.Mesh>(null);
  const phase = (index / params.count) * Math.PI * 2;
  const orbit = radius * (0.55 + 0.12 * (index % 3));
  const height = 5 + (index % 4) * 0.8;
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const a = phase + t * params.speed;
    const g = body.current;
    if (g) {
      g.position.set(Math.cos(a) * orbit, height + Math.sin(t * 0.7 + index) * 0.4, Math.sin(a) * orbit);
      g.rotation.y = -a;
    }
    const flap = Math.sin(t * params.flapHz * Math.PI * 2 + index) * 0.6;
    if (left.current) left.current.rotation.z = flap;
    if (right.current) right.current.rotation.z = -flap;
  });
  return (
    <group ref={body} scale={params.scale}>
      <mesh ref={left} geometry={WING} material={MATERIAL} />
      <mesh ref={right} geometry={WING} material={MATERIAL} scale={[-1, 1, 1]} />
    </group>
  );
}

/** A small flock circling above the island; only present when the view's `bats` flag is set. */
export function Bats({ view, reducedMotion }: { view: VillageViewModel; reducedMotion?: boolean }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const radius = useMemo(() => {
    let max = 2;
    for (const c of view.citizens) max = Math.max(max, hexDistance(CASTLE_TILE, c.tile));
    return (max + 1) * 1.7 + 2;
  }, [view.citizens]);
  if (!view.bats) return null;
  const params = batParams(reduced);
  return (
    <group>
      {Array.from({ length: params.count }, (_, i) => (
        <Bat key={i} index={i} params={params} radius={radius} />
      ))}
    </group>
  );
}
