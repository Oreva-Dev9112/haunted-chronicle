import { useMemo } from "react";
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

/**
 * Red light over each sick district and a warm one over each freed district (Big3.tsx),
 * plus a soft ground glow disc under every one. Static: nothing flickers or flashes.
 */
export function DistrictGlow({ view }: { view: VillageViewModel }) {
  const glows = useMemo(() => buildGlows(view).filter((glow) => glow.kind === "freed"), [view.districts, view.citizens]);
  const map = useMemo(discTexture, []);
  return (
    <group name="district-glow">
      {glows.map((g, i) => {
        // Capped so the nearest roof never gets more light than the moon gives; falls off by distance squared.
        const light = glowLightFor(g.kind, g.radius);
        return (
        <group key={g.id} position={[g.x, 0, g.z]}>
          {i < MAX_GLOW_LIGHTS && (
            <pointLight
              position={[0, light.height, 0]}
              color={g.kind === "sick" ? RED : WARM}
              intensity={light.intensity}
              distance={light.distance}
              decay={light.decay}
            />
          )}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.08, 0]} renderOrder={1}>
            <circleGeometry args={[glowDiscRadius(g.kind, g.radius), 32]} />
            <meshBasicMaterial
              map={map}
              color={g.kind === "sick" ? RED : WARM}
              transparent
              opacity={g.kind === "sick" ? 0.35 : 0.14}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </group>
        );
      })}
    </group>
  );
}
