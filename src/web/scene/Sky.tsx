import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Ambience, CloudStyle } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { useReducedMotion } from "../state/reducedMotion";
import { CLOUD_OPACITY, cloudPlacement, cloudScale, cloudSlots } from "./sceneMath";

export const CLOUD_MODELS = [31, 32] as const;

/** Lighting numbers from reference/look/Big3.tsx (lines 556-562). Positions are for the prototype island. */
interface Look {
  bg: string;
  fog: string;
  sun: string;
  sunIntensity: number;
  sunPos: readonly [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
}

export const DAY: Look = {
  bg: "#a9d3e0",
  fog: "#bcdbe4",
  sun: "#ffe0b0",
  sunIntensity: 3.0,
  sunPos: [22, 28, 16],
  hemiSky: "#d6ecff",
  hemiGround: "#6a5a3a",
  hemiIntensity: 1.2,
  exposure: 1.05,
};

export const NIGHT: Look = {
  bg: "#080b0e",
  fog: "#0b1216",
  sun: "#aac2ff",
  sunIntensity: 2.8,
  sunPos: [-18, 26, -14],
  hemiSky: "#4a5a80",
  hemiGround: "#100c08",
  hemiIntensity: 1.0,
  exposure: 1.55,
};

export const lookFor = (a: Ambience): Look => (a === "night" ? NIGHT : DAY);

/** Prototype camera distance, sqrt(30^2 + 27^2). Fog and shadow bounds scale with the real distance over this. */
export const REFERENCE_DISTANCE = Math.hypot(30, 27);
export const FOG_NEAR = 42;
export const FOG_FAR = 100;
/** Prototype shadow half-extent. */
export const SHADOW_EXTENT = 24;

/** Fog near/far in world units: the prototype's 42 to 100, scaled so a bigger island is never fogged out. */
export function fogRange(cameraDistance = REFERENCE_DISTANCE): [number, number] {
  const k = Math.max(cameraDistance, 1) / REFERENCE_DISTANCE;
  return [FOG_NEAR * k, FOG_FAR * k];
}

const CLOUD_COUNT = 9;
const CLOUD_SLOTS = cloudSlots(CLOUD_COUNT);

/**
 * Small, high, semi-transparent clouds that drift around a ring outside the island, so they never
 * cross the village from the default camera. Clouds neither write depth nor cast shadows.
 */
function Clouds({ style, still, islandRadius, scale }: { style: CloudStyle; still: boolean; islandRadius: number; scale: number }) {
  const kit = useKit();
  const refs = useRef<(THREE.Group | null)[]>([]);
  const parts = useMemo(() => {
    if (!kit || kit === "failed") return null;
    return CLOUD_MODELS.map((m) => kit.parts(m));
  }, [kit]);

  // Cloned materials keep the shared kit materials untouched.
  const styled = useMemo(() => {
    if (!parts) return null;
    return parts.map((list) =>
      list.map((p): KitPart => {
        const mats = Array.isArray(p.material) ? p.material : [p.material];
        const cloned = mats.map((m) => {
          const c = m.clone() as THREE.MeshStandardMaterial;
          if (style === "dark" && c.color) c.color = new THREE.Color("#3a3644");
          if (style === "dark" && "emissive" in c) c.emissive = new THREE.Color("#000000");
          c.transparent = true;
          c.opacity = style === "dark" ? CLOUD_OPACITY.night : CLOUD_OPACITY.day;
          c.depthWrite = false;
          return c;
        });
        return { geometry: p.geometry, material: Array.isArray(p.material) ? cloned : cloned[0]! };
      }),
    );
  }, [parts, style]);

  useEffect(
    () => () => {
      for (const list of styled ?? [])
        for (const p of list) for (const m of Array.isArray(p.material) ? p.material : [p.material]) m.dispose();
    },
    [styled],
  );

  const place = (t: number) => {
    CLOUD_SLOTS.forEach((slot, i) => {
      const g = refs.current[i];
      if (!g) return;
      const c = cloudPlacement(slot, i, CLOUD_COUNT, t, islandRadius, scale);
      g.position.set(c.x, c.y, c.z);
    });
  };

  // Drift is the elapsed time; under reduced motion the clouds stay at their start positions.
  useFrame(({ clock }) => {
    if (!still) place(clock.elapsedTime);
  });
  useLayoutEffect(() => {
    if (still) place(0);
  });

  if (!styled) return null;
  return (
    <group>
      {CLOUD_SLOTS.map((slot, i) => {
        const c = cloudPlacement(slot, i, CLOUD_COUNT, 0, islandRadius, scale);
        return (
          <group
            key={i}
            ref={(g) => {
              refs.current[i] = g;
            }}
            position={[c.x, c.y, c.z]}
            scale={cloudScale(slot, scale)}
          >
            {styled[slot.model]!.map((p, j) => (
              <mesh key={j} geometry={p.geometry} material={p.material} renderOrder={2} />
            ))}
          </group>
        );
      })}
    </group>
  );
}

export interface SkyProps {
  ambience: Ambience;
  clouds: CloudStyle;
  /** Island radius in tiles; scales the sun, shadow bounds and clouds with the island. */
  islandRadius: number;
  /** Distance from the camera to the island centre; scales the fog. */
  cameraDistance?: number;
}

interface Cur {
  bg: THREE.Color;
  fog: THREE.Color;
  sun: THREE.Color;
  sunI: number;
  pos: THREE.Vector3;
  hs: THREE.Color;
  hg: THREE.Color;
  hI: number;
  exposure: number;
}

const curOf = (l: Look, k: number): Cur => ({
  bg: new THREE.Color(l.bg),
  fog: new THREE.Color(l.fog),
  sun: new THREE.Color(l.sun),
  sunI: l.sunIntensity,
  pos: new THREE.Vector3(...l.sunPos).multiplyScalar(k),
  hs: new THREE.Color(l.hemiSky),
  hg: new THREE.Color(l.hemiGround),
  hI: l.hemiIntensity,
  exposure: l.exposure,
});

/**
 * Sun (shadow casting, 2048 map), hemisphere light, fog, background, tone-mapping exposure and
 * drifting clouds. Cozy day or cursed night. Reduced motion cuts straight to the target; otherwise
 * values ease over about a second (no flash).
 */
export function Sky({ ambience, clouds, islandRadius, cameraDistance = REFERENCE_DISTANCE }: SkyProps) {
  const reduced = useReducedMotion();
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const [near, far] = fogRange(cameraDistance);
  const k = Math.max(islandRadius, 1) / 9;
  const target = lookFor(ambience);

  const fog = useMemo(() => new THREE.Fog(target.fog, near, far), []); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = useRef<Cur>(curOf(target, k));
  const fresh = useRef(true);

  const apply = (c: Cur) => {
    if (sun.current) {
      sun.current.color.copy(c.sun);
      sun.current.intensity = c.sunI;
      sun.current.position.copy(c.pos);
    }
    if (hemi.current) {
      hemi.current.color.copy(c.hs);
      hemi.current.groundColor.copy(c.hg);
      hemi.current.intensity = c.hI;
    }
    fog.color.copy(c.fog);
    scene.background = c.bg;
    gl.toneMappingExposure = c.exposure;
  };

  useLayoutEffect(() => {
    scene.fog = fog;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    return () => {
      scene.fog = null;
      scene.background = null;
    };
  }, [scene, fog, gl]);

  useLayoutEffect(() => {
    fog.near = near;
    fog.far = far;
  }, [fog, near, far]);

  // Reduced motion (or first paint): cut straight to the target values with no transition.
  useLayoutEffect(() => {
    if (!reduced && !fresh.current) return;
    fresh.current = false;
    cur.current = curOf(target, k);
    apply(cur.current);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Otherwise ease toward the target: a slow fade, never a flash.
  useFrame((_, dt) => {
    if (reduced) return;
    const c = cur.current;
    const e = 1 - Math.exp(-Math.min(dt, 0.1) * 2.5);
    c.bg.lerp(new THREE.Color(target.bg), e);
    c.fog.lerp(new THREE.Color(target.fog), e);
    c.sun.lerp(new THREE.Color(target.sun), e);
    c.sunI += (target.sunIntensity - c.sunI) * e;
    c.pos.lerp(new THREE.Vector3(...target.sunPos).multiplyScalar(k), e);
    c.hs.lerp(new THREE.Color(target.hemiSky), e);
    c.hg.lerp(new THREE.Color(target.hemiGround), e);
    c.hI += (target.hemiIntensity - c.hI) * e;
    c.exposure += (target.exposure - c.exposure) * e;
    apply(c);
  });

  const extent = SHADOW_EXTENT * k;
  return (
    <>
      <hemisphereLight ref={hemi} args={[target.hemiSky, target.hemiGround, target.hemiIntensity]} />
      <directionalLight
        ref={sun}
        position={[target.sunPos[0] * k, target.sunPos[1] * k, target.sunPos[2] * k]}
        color={target.sun}
        intensity={target.sunIntensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0005}
        shadow-camera-left={-extent}
        shadow-camera-right={extent}
        shadow-camera-top={extent}
        shadow-camera-bottom={-extent}
        shadow-camera-near={1}
        shadow-camera-far={120 * k}
      />
      <Clouds style={clouds} still={reduced} islandRadius={islandRadius} scale={k} />
    </>
  );
}
