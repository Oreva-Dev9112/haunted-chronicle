import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { deriveVillagePaths, pathPolyline } from "@core/scenery";
import type { VillageViewModel } from "@core/view";
import { easeDawn } from "../state/dawn";
import { getDawn } from "../state/dawnStore";
import type { QualityTier } from "../state/quality";
import { jinxIntroElapsed } from "../state/jinxIntro";
import { FOG_NEAR_END, FOG_NEAR_START, FOG_PUFF_PEAK_ALPHA, FOG_PUFFS, GRAVE_MIST_CAP, fogLanesFrom, fogPose, fogPuffs, graveMistPuffs, puffProfile, puffVertical, type FogPose } from "./fogMath";
import { graveSpots, tombSpots } from "./death";
import { jinxFogRoll, puffRollScale } from "./jinxIntro";
import { newWind, windAt } from "./wind";

/** One upright unit quad facing +z; each instance turns it toward the camera. */
const PUFF = new THREE.PlaneGeometry(1, 1);
/** Pale cold blue-grey: reads against the dark green ground (the sky is near black, so it is not the sky colour). */
export const FOG_COLOR = "#93a9c4";
/** Opacity of one puff at full strength: its centre alpha. The texture peaks at 1, so this is the per-puff peak alpha (lower than the old 0.4675; overlap builds the banks). */
export const FOG_OPACITY = FOG_PUFF_PEAK_ALPHA;

const TEX = 128;
/** Soft mist sprite: gaussian-like radial alpha (puffProfile, no rim), thinning toward the top (puffVertical). */
function fogTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TEX;
  const g = canvas.getContext("2d");
  if (g) {
    const img = g.createImageData(TEX, TEX);
    const half = (TEX - 1) / 2;
    for (let y = 0; y < TEX; y++) {
      const v = 1 - y / (TEX - 1);
      for (let x = 0; x < TEX; x++) {
        const r = Math.hypot(x - half, y - half) / half;
        const o = (y * TEX + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(255 * puffProfile(r) * puffVertical(v));
      }
    }
    g.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fade each puff by its distance from the camera (the same smoothstep as fogNearFade). */
function addNearFade(m: THREE.MeshBasicMaterial): void {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vNearFade;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 puffC = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vNearFade = smoothstep(${FOG_NEAR_START.toFixed(1)}, ${FOG_NEAR_END.toFixed(1)}, length(puffC.xyz));`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vNearFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\n  diffuseColor.a *= vNearFade;");
  };
  m.customProgramCacheKey = () => "ground-fog-near-fade";
}
/**
 * Cursed-only low fog (task 23.18): one InstancedMesh of soft upright puffs, each turned toward the camera,
 * standing on the ground and reaching at most FOG_TOP (about door height). Placement follows the density
 * profile in fogMath: thickest on the outer ring, pooling along the lanes and at junctions, thin at the
 * centre. The puffs creep slowly with the shared wind and fade out with the dawn; reduced motion keeps
 * them still but visible. The material is not tone mapped and not scene-fogged: ACES at night exposure and
 * the scene fog turned the old grey-green puffs into the colour of the ground they lay on.
 * Positions are written in place each frame: nothing is allocated per frame.
 */
export function GroundFog({ view, quality, radius, reduced, share = 1 }: { view: VillageViewModel; quality: QualityTier; radius: number; reduced: boolean; share?: number }) {
  const land = Math.max(2 * radius, 4);
  const lanes = useMemo(() => {
    const tileByPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
    const paths = deriveVillagePaths(
      view.districts.map((d) => ({
        id: d.id,
        seedAnchor: d.seedAnchor,
        citizenTiles: d.citizenPaths.flatMap((p) => (tileByPath.has(p) ? [tileByPath.get(p)!] : [])),
      })),
    );
    return fogLanesFrom(paths.map((p) => pathPolyline(p)));
  }, [view.citizens, view.districts]);
  // Thin mist over the stones: a few extra low puffs at every headstone and secret grave, in the same draw call.
  const anchors = useMemo(() => [...tombSpots(view.tombstones), ...graveSpots(view)], [view.tombstones, view.citizens]);
  const puffs = useMemo(
    () => [...fogPuffs(Math.round(FOG_PUFFS[quality] * share), land, lanes), ...graveMistPuffs(anchors, land, Math.floor(GRAVE_MIST_CAP * share))],
    [quality, share, land, lanes, anchors],
  );
  const texture = useMemo(fogTexture, []);
  const material = useMemo(() => {
    // depthTest on, depthWrite off, drawn in the transparent pass after every opaque Citizen: a puff behind
    // a Citizen is hidden by it and one in front only tints it lightly.
    const m = new THREE.MeshBasicMaterial({ map: texture, color: FOG_COLOR, transparent: true, opacity: FOG_OPACITY, depthTest: true, depthWrite: false, fog: false, toneMapped: false });
    addNearFade(m);
    return m;
  }, [texture]);
  useEffect(() => () => { material.dispose(); texture.dispose(); }, [material, texture]);
  const ref = useRef<THREE.InstancedMesh>(null);
  const work = useMemo(() => ({ wind: newWind(), pose: { x: 0, z: 0, scale: 1 } as FogPose }), []);

  useFrame(({ clock, camera }) => {
    const m = ref.current;
    if (!m) return;
    const fade = 1 - easeDawn(getDawn());
    m.visible = fade > 0.01;
    material.opacity = FOG_OPACITY * fade;
    if (!m.visible) return;
    const tS = reduced ? 0 : clock.elapsedTime;
    windAt(tS * 1000, 0, 0, "cursed", reduced, work.wind);
    const cx = camera.position.x;
    const cz = camera.position.z;
    // At the real JINX the fog rolls in from the edges over about 3 s (1 everywhere else, and under reduced motion).
    const roll = jinxFogRoll(jinxIntroElapsed(reduced));
    const arr = m.instanceMatrix.array as Float32Array;
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i]!;
      fogPose(p, tS, work.wind, work.pose);
      const grow = roll >= 1 ? 1 : puffRollScale(p.r01, roll);
      const w = p.width * work.pose.scale * grow;
      const h = p.height * (0.6 + 0.4 * work.pose.scale) * grow;
      // Turn the quad about the vertical axis so it faces the camera.
      const yaw = Math.atan2(cx - work.pose.x, cz - work.pose.z);
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const o = i * 16;
      arr[o] = c * w; arr[o + 1] = 0; arr[o + 2] = -s * w; arr[o + 3] = 0;
      arr[o + 4] = 0; arr[o + 5] = h; arr[o + 6] = 0; arr[o + 7] = 0;
      arr[o + 8] = s; arr[o + 9] = 0; arr[o + 10] = c; arr[o + 11] = 0;
      arr[o + 12] = work.pose.x; arr[o + 13] = 0.03 + h / 2; arr[o + 14] = work.pose.z; arr[o + 15] = 1;
    }
    m.instanceMatrix.needsUpdate = true;
  });

  if (puffs.length === 0) return null;
  return (
    <group name="ground-fog">
      <instancedMesh key={puffs.length} ref={ref} args={[PUFF, material, puffs.length]} frustumCulled={false} renderOrder={3} />
    </group>
  );
}
