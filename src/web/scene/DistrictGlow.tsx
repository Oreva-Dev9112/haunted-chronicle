import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { tileToWorld } from "./tiles";
import { glowDiscRadius, glowLightFor } from "./sceneMath";

/** Point lights are limited so the shader stays cheap; glow discs cover every district. */
export const MAX_GLOW_LIGHTS = 12;

const RED = "#ff2a18";
/** Warm amber lantern light, kept to small pools. */
const WARM = "#ff9640";

export interface Glow {
  id: string;
  kind: "sick" | "freed";
  x: number;
  z: number;
  /** World radius that covers the district's houses. */
  radius: number;
}

/**
 * Pure: one glow per sick (redGlow) or freed (decor) district, from the view model only.
 * Sick districts come first, so they keep their point light when the cap is reached.
 */
export function buildGlows(view: Pick<VillageViewModel, "districts" | "citizens">): Glow[] {
  const tileOf = new Map(view.citizens.map((c) => [c.path, c.tile]));
  const out: Glow[] = [];
  for (const d of view.districts) {
    const kind = d.redGlow ? "sick" : d.decor !== null ? "freed" : null;
    if (kind === null) continue;
    const pts = d.citizenPaths.map((p) => tileOf.get(p)).filter((t) => t !== undefined).map((t) => tileToWorld(t));
    if (pts.length === 0) pts.push(tileToWorld(d.seedAnchor));
    const x = pts.reduce((n, p) => n + p[0], 0) / pts.length;
    const z = pts.reduce((n, p) => n + p[1], 0) / pts.length;
    const radius = Math.max(2.4, ...pts.map((p) => Math.hypot(p[0] - x, p[1] - z) + 1.6));
    out.push({ id: d.id, kind, x, z, radius });
  }
  return out.sort((a, b) => (a.kind === b.kind ? (a.id < b.id ? -1 : 1) : a.kind === "sick" ? -1 : 1));
}

const discTexture = (() => {
  let tex: THREE.CanvasTexture | undefined;
  return (): THREE.CanvasTexture => {
    if (tex) return tex;
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    if (g) {
      const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, "rgba(255,255,255,0.9)");
      grad.addColorStop(0.6, "rgba(255,255,255,0.45)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
    tex = new THREE.CanvasTexture(c);
    return tex;
  };
})();

/** Unit disc lying on the ground; each instance scales it to its district's glow radius. */
const DISC = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);
const scratchM = new THREE.Matrix4();
const scratchP = new THREE.Vector3();
const scratchS = new THREE.Vector3();
const NO_TURN = new THREE.Quaternion();

/**
 * A warm light over each freed district and a soft ground glow disc under every one (Big3.tsx). Static:
 * nothing flickers or flashes. Only freed districts show a glow (sick ones show their red house windows
 * and embers instead), so the discs share one look and are drawn as one InstancedMesh.
 */
export function DistrictGlow({ view }: { view: VillageViewModel }) {
  const glows = useMemo(() => buildGlows(view).filter((glow) => glow.kind === "freed"), [view.districts, view.citizens]);
  const map = useMemo(discTexture, []);
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ map, color: WARM, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    [map],
  );
  useEffect(() => () => material.dispose(), [material]);
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    glows.forEach((g, i) => {
      const r = glowDiscRadius(g.kind, g.radius);
      mesh.setMatrixAt(i, scratchM.compose(scratchP.set(g.x, 0.08, g.z), NO_TURN, scratchS.set(r, r, r)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [glows]);
  return (
    <group name="district-glow">
      {glows.map((g, i) => {
        // Capped so the nearest roof never gets more light than the moon gives; falls off by distance squared.
        const light = glowLightFor(g.kind, g.radius);
        return (
          i < MAX_GLOW_LIGHTS && (
            <pointLight key={g.id} position={[g.x, light.height, g.z]} color={WARM} intensity={light.intensity} distance={light.distance} decay={light.decay} />
          )
        );
      })}
      {glows.length > 0 && <instancedMesh key={glows.length} ref={ref} name="district-glow-discs" args={[DISC, material, glows.length]} renderOrder={1} />}
    </group>
  );
}
