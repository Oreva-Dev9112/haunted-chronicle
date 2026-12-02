import { hyp } from "./hyp";
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_TILE } from "@core/layout";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import type { QualityTier } from "../state/quality";
import { islandRadiusOf, islandScale } from "./camera";
import { BAT_SCALE, batOrbitPoint, keepAwayFrom } from "./sceneMath";
import { particleBudget } from "./lifeMath";
import { tileToWorld } from "./tiles";
import { batFlight } from "../state/dawn";
import { getStartle } from "../state/startle";
import { batBurstAmount, batBurstOffset, batsStartled, newOffset } from "./startle";
import { getDawn, useDawnSelector } from "../state/dawnStore";
import { fillHouseBats, houseBatPlan, type HouseBat } from "./creatures";

export interface BatParams {
  /** Angular speed in radians per second. */
  speed: number;
  /** Wing flaps per second. */
  flapHz: number;
  scale: number;
}

export const NORMAL_BATS: BatParams = { speed: 0.5, flapHz: 6, scale: 0.8 };

/** Bat count for a tier: the particle budget, so reduced motion has no bats at all. */
export function batCount(tier: QualityTier, reducedMotion: boolean): number {
  return particleBudget(tier, reducedMotion).bats;
}

/** Both wings in one geometry (+x and mirrored -x); the flap is a vertex rotation in the shader. */
const GEOMETRY = (() => {
  const g = new THREE.BufferGeometry();
  const v = [0, 0, -0.12, 0.7, 0.05, -0.22, 0.55, 0, 0.18];
  const m = v.map((n, i) => (i % 3 === 0 ? -n : n));
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([...v, ...m]), 3));
  g.computeVertexNormals();
  return g;
})();

const FLAP = { value: 0 };
function batMaterial(flapHz: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: "#150d1c", side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uBatTime = FLAP;
    shader.vertexShader = "uniform float uBatTime;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
  {
    float flap = sin(uBatTime * ${(flapHz * Math.PI * 2).toFixed(4)} + float(gl_InstanceID)) * 0.6;
    float side = sign(transformed.x);
    transformed.y += abs(transformed.x) * sin(flap);
    transformed.x = side * abs(transformed.x) * cos(flap);
  }`,
    );
  };
  m.customProgramCacheKey = () => "hc-bat";
  return m;
}

function Flock({ count, houseBats, reduced, params, islandRadius, scale }: { count: number; houseBats: readonly HouseBat[]; reduced: boolean; params: BatParams; islandRadius: number; scale: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const material = useMemo(() => batMaterial(params.flapHz), [params.flapHz]);
  useEffect(() => () => material.dispose(), [material]);
  const [cx, cz] = tileToWorld(CASTLE_TILE);
  const work = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), cam: [0, 0, 0] as [number, number, number], off: newOffset() }), []);
  useFrame(({ clock, camera }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const t = clock.elapsedTime;
    FLAP.value = t;
    const fly = batFlight(getDawn());
    // A nearby lightning strike scatters the flock outward fast; it circles back to the tower orbit a few seconds later (task 23.27).
    const startle = getStartle();
    let burst = batBurstAmount(t * 1000 - startle.atMs, false);
    if (burst > 0 && !batsStartled(startle.x, startle.z, cx, cz, startle.worldRadius)) burst = 0;
    work.cam[0] = camera.position.x;
    work.cam[1] = camera.position.y;
    work.cam[2] = camera.position.z;
    for (let i = 0; i < count; i++) {
      const orbit = batOrbitPoint(i, count, t, params.speed, islandRadius, scale);
      orbit[0] += cx;
      orbit[2] += cz;
      if (burst > 0) {
        batBurstOffset(i, burst, work.off);
        orbit[0] += work.off.x;
        orbit[1] += work.off.y;
        orbit[2] += work.off.z;
      }
      // A bat that would come close to the camera (for example when the user zooms in) is pushed out.
      const p = keepAwayFrom(orbit, work.cam);
      // At the finish the flock leaves: drifts outward and up, and shrinks away.
      const r = hyp(p[0], p[2]) || 1;
      const out = (fly.outward * scale) / r;
      work.p.set(p[0] + p[0] * out, p[1] + fly.up * scale, p[2] + p[2] * out);
      const next = batOrbitPoint(i, count, t + 0.05, params.speed, islandRadius, scale);
      work.q.setFromAxisAngle(work.up, Math.PI / 2 - Math.atan2(next[2] + cz - orbit[2], next[0] + cx - orbit[0]));
      work.s.setScalar(params.scale * BAT_SCALE * Math.max(fly.scale, 0.0001));
      work.m.compose(work.p, work.q, work.s);
      mesh.setMatrixAt(i, work.m);
    }
    // The bats circling low over Sick houses (task 27.3) share this mesh: instances after the castle flock.
    fillHouseBats(houseBats, t, reduced, work.cam[0], work.cam[1], work.cam[2], mesh.instanceMatrix.array as Float32Array, count);
    mesh.instanceMatrix.needsUpdate = true;
  });
  const total = count + houseBats.length;
  return <instancedMesh key={total} ref={ref} name="bats" args={[GEOMETRY, material, total]} frustumCulled={false} />;
}

/**
 * A small flock circling high around the Castle tower (one InstancedMesh). The view's `bats` flag
 * stays "this is the night flock"; the finish dawn is separate: the bats fly off by dawn 0.6 and are
 * not rendered after that. With reduced motion there are no bats.
 */
export function Bats({ view, reducedMotion, quality = "high" }: { view: VillageViewModel; reducedMotion?: boolean; quality?: QualityTier }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const islandRadius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);
  const scale = islandScale(islandRadius);
  const here = useDawnSelector((d) => batFlight(d).present);
  const count = batCount(quality, reduced);
  // Over Sick houses (Cursed_View only, none once finished): 2 or 3 per house, at most 24, half on Low. They stay with reduced motion (hovering).
  const houseBats = useMemo(() => houseBatPlan(view, quality), [view, quality]);
  if (!view.bats || !here || (count === 0 && houseBats.length === 0)) return null;
  return <Flock count={count} houseBats={houseBats} reduced={reduced} params={NORMAL_BATS} islandRadius={islandRadius} scale={scale} />;
}
