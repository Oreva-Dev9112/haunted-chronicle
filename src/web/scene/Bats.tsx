import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { islandRadiusOf, islandScale } from "./camera";
import { BAT_SCALE, batOrbitPoint, keepAwayFrom } from "./sceneMath";
import { batFlight } from "../state/dawn";
import { getDawn, useDawnSelector } from "../state/dawnStore";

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

function Bat({ index, params, islandRadius, scale }: { index: number; params: BatParams; islandRadius: number; scale: number }) {
  const body = useRef<THREE.Group>(null);
  const left = useRef<THREE.Mesh>(null);
  const right = useRef<THREE.Mesh>(null);
  useFrame(({ clock, camera }) => {
    const t = clock.getElapsedTime();
    const orbit = batOrbitPoint(index, params.count, t, params.speed, islandRadius, scale);
    const cam = camera.position;
    // A bat that would come close to the camera (for example when the user zooms in) is pushed out.
    const p = keepAwayFrom(orbit, [cam.x, cam.y, cam.z]);
    // At the finish the flock leaves: drifts outward and up, and shrinks away.
    const fly = batFlight(getDawn());
    const g = body.current;
    if (g) {
      const r = Math.hypot(p[0], p[2]) || 1;
      const out = (fly.outward * scale) / r;
      g.position.set(p[0] + p[0] * out, p[1] + fly.up * scale, p[2] + p[2] * out);
      g.scale.setScalar(params.scale * BAT_SCALE * Math.max(fly.scale, 0.0001));
      const next = batOrbitPoint(index, params.count, t + 0.05, params.speed, islandRadius, scale);
      g.rotation.y = Math.PI / 2 - Math.atan2(next[2] - orbit[2], next[0] - orbit[0]);
    }
    const flap = Math.sin(t * params.flapHz * Math.PI * 2 + index) * 0.6;
    if (left.current) left.current.rotation.z = flap;
    if (right.current) right.current.rotation.z = -flap;
  });
  return (
    <group ref={body} scale={params.scale * BAT_SCALE}>
      <mesh ref={left} geometry={WING} material={MATERIAL} />
      <mesh ref={right} geometry={WING} material={MATERIAL} scale={[-1, 1, 1]} />
    </group>
  );
}

/**
 * A small flock circling above the island. The view's `bats` flag stays "this is the night flock";
 * the finish dawn is separate: the bats fly off by dawn 0.6 and are not rendered after that.
 */
export function Bats({ view, reducedMotion }: { view: VillageViewModel; reducedMotion?: boolean }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const islandRadius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);
  const scale = islandScale(islandRadius);
  const here = useDawnSelector((d) => batFlight(d).present);
  if (!view.bats || !here) return null;
  const params = batParams(reduced);
  return (
    <group>
      {Array.from({ length: params.count }, (_, i) => (
        <Bat key={i} index={i} params={params} islandRadius={islandRadius} scale={scale} />
      ))}
    </group>
  );
}
