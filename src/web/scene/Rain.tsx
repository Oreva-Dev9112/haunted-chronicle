import { hyp } from "./hyp";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { REFERENCE_DISTANCE } from "./Sky";
import { GROUND_Y } from "./sceneMath";
import { NEAR_FADE_END, NEAR_FADE_START, RAIN_FALL_SPEED, SPLASH_BRIGHTNESS, STREAK_MAX_PX, STREAK_MIN_PX, activeDrops, activeSplashes, dropBases, dropPose, nearFade, projectionScalePx, rainSlant, splashPose, type DropPose, type SplashPose } from "./rainMath";
import { newWind, windAt } from "./wind";
import type { ParticleBudget } from "./lifeMath";
import { getRainLevel } from "../state/stormFx";

const UP = new THREE.Vector3(0, 1, 0);
const STREAK = new THREE.BoxGeometry(1, 1, 1);
const RING = new THREE.RingGeometry(0.72, 1, 24).rotateX(-Math.PI / 2);

export interface RainProps {
  /** Cursed view: rain may fall (the amount comes from the shown rain level). */
  active: boolean;
  budget: ParticleBudget;
  /** Island radius in tiles. */
  radius: number;
  /** Camera distance, so thin streaks stay a pixel or two wide at any zoom. */
  fitDistance: number;
}

/**
 * Slanted rain streaks in one InstancedMesh and expanding splash rings in another. The slant and
 * drift follow the shared wind (`windAt`); how many drops and rings show follows the shown rain level
 * (a pure function of the cursed view's sick count). Instance data is written in place every frame:
 * nothing is allocated per frame. Reduced motion has a zero budget, so nothing is drawn.
 */
export function Rain({ active, budget, radius, fitDistance }: RainProps) {
  const drops = useRef<THREE.InstancedMesh>(null);
  const rings = useRef<THREE.InstancedMesh>(null);
  const dk = Math.max(fitDistance / REFERENCE_DISTANCE, 0.6);
  const areaR = 2 * radius + 2;
  const height = 10 * Math.max(radius / 9, 0.8);
  const bases = useMemo(() => dropBases(budget.rain, areaR * 1.1), [budget.rain, areaR]);
  const work = useMemo(
    () => ({ wind: newWind(), pose: { x: 0, y: 0, z: 0 } as DropPose, splash: { x: 0, z: 0, radius: 0, fade: 0 } as SplashPose, v: new THREE.Vector3(), q: new THREE.Quaternion(), rot: new THREE.Matrix4(), c: new THREE.Color() }),
    [],
  );
  const pxScale = useMemo(() => ({ value: 1 }), []);
  const streakMaterial = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({ color: "#b9d0e8", transparent: true, opacity: 0.3, depthWrite: false, fog: false });
    // Task 23.19: clamp each streak's on-screen width to STREAK_MIN_PX..STREAK_MAX_PX and fade it out near the
    // camera, with the formulas of streakWidthPx / nearFade in rainMath.ts. uPxScale = pixels per world unit at distance 1.
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPxScale = pxScale;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uPxScale;\nvarying float vNearFade;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vec4 streakC = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float streakDist = max(length(streakC.xyz), 1e-4);
          float streakPx = max(length(instanceMatrix[0].xyz) * uPxScale / streakDist, 1e-6);
          transformed.xz *= clamp(streakPx, ${STREAK_MIN_PX.toFixed(2)}, ${STREAK_MAX_PX.toFixed(2)}) / streakPx;
          vNearFade = smoothstep(${NEAR_FADE_START.toFixed(1)}, ${NEAR_FADE_END.toFixed(1)}, streakDist);`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vNearFade;")
        .replace("#include <color_fragment>", "#include <color_fragment>\n  diffuseColor.a *= vNearFade;");
    };
    m.customProgramCacheKey = () => "rain-thin-streaks";
    return m;
  }, [pxScale]);
  const ringMaterial = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, forceSinglePass: true }), []);
  useEffect(() => () => { streakMaterial.dispose(); ringMaterial.dispose(); }, [streakMaterial, ringMaterial]);

  // Splash rings use instance colours as brightness; make sure the colour buffer exists.
  useLayoutEffect(() => {
    const m = rings.current;
    if (!m) return;
    for (let i = 0; i < budget.splashes; i++) m.setColorAt(i, work.c.setScalar(0));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [budget.splashes, work]);

  useFrame(({ clock, camera, size }) => {
    // Pixel scale follows the viewport height (CSS px, so a pixel-ratio change does not thicken streaks) and the lens.
    pxScale.value = projectionScalePx((camera as THREE.PerspectiveCamera).fov ?? 50, size.height);
    const level = active ? getRainLevel() : 0;
    const d = drops.current;
    const r = rings.current;
    const nDrops = d ? activeDrops(level, budget.rain) : 0;
    const nRings = r ? activeSplashes(level, budget.splashes) : 0;
    if (d) {
      d.visible = nDrops > 0;
      d.count = nDrops;
    }
    if (r) {
      r.visible = nRings > 0;
      r.count = nRings;
    }
    if (nDrops === 0 && nRings === 0) return;
    const tMs = clock.elapsedTime * 1000;
    const tS = clock.elapsedTime;
    const { wind, pose, splash, v, q, rot, c } = work;
    windAt(tMs, 0, 0, "cursed", false, wind);
    if (d && nDrops > 0) {
      const slant = rainSlant(wind.strength);
      v.set(wind.dirX * slant, -1, wind.dirZ * slant).normalize();
      q.setFromUnitVectors(UP, v);
      rot.makeRotationFromQuaternion(q);
      const e = rot.elements;
      const thick = 0.03 * dk;
      const len = 0.85 * Math.max(dk, 0.8);
      const arr = d.instanceMatrix.array as Float32Array;
      for (let i = 0; i < nDrops; i++) {
        dropPose(bases[i]!, tS, height, RAIN_FALL_SPEED, slant, wind, pose);
        const L = len * bases[i]!.len;
        const o = i * 16;
        arr[o] = e[0]! * thick; arr[o + 1] = e[1]! * thick; arr[o + 2] = e[2]! * thick; arr[o + 3] = 0;
        arr[o + 4] = e[4]! * L; arr[o + 5] = e[5]! * L; arr[o + 6] = e[6]! * L; arr[o + 7] = 0;
        arr[o + 8] = e[8]! * thick; arr[o + 9] = e[9]! * thick; arr[o + 10] = e[10]! * thick; arr[o + 11] = 0;
        arr[o + 12] = pose.x; arr[o + 13] = pose.y; arr[o + 14] = pose.z; arr[o + 15] = 1;
      }
      d.instanceMatrix.needsUpdate = true;
      streakMaterial.opacity = 0.2 + 0.22 * level;
    }
    if (r && nRings > 0) {
      const arr = r.instanceMatrix.array as Float32Array;
      const land = Math.max(2 * radius * 0.92, 2);
      for (let j = 0; j < nRings; j++) {
        splashPose(j, tS, land, splash);
        const s = splash.radius * Math.max(dk, 0.8);
        const o = j * 16;
        arr.fill(0, o, o + 16);
        arr[o] = s; arr[o + 5] = s; arr[o + 10] = s; arr[o + 15] = 1;
        arr[o + 12] = splash.x; arr[o + 13] = GROUND_Y + 0.06; arr[o + 14] = splash.z;
        const near = nearFade(hyp(splash.x - camera.position.x, GROUND_Y - camera.position.y, splash.z - camera.position.z));
        r.setColorAt(j, c.setScalar(splash.fade * SPLASH_BRIGHTNESS * near));
      }
      r.instanceMatrix.needsUpdate = true;
      if (r.instanceColor) r.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="cursed-rain">
      {budget.rain > 0 && <instancedMesh key={`d${budget.rain}`} ref={drops} name="rain-streaks" args={[STREAK, streakMaterial, budget.rain]} visible={false} frustumCulled={false} renderOrder={6} />}
      {budget.splashes > 0 && <instancedMesh key={`s${budget.splashes}`} ref={rings} name="rain-splashes" args={[RING, ringMaterial, budget.splashes]} visible={false} frustumCulled={false} renderOrder={5} />}
    </group>
  );
}
