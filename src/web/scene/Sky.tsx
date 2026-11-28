import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Ambience, CloudStyle } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { useReducedMotion } from "../state/reducedMotion";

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

/** Nine clouds like the prototype (Big3.tsx): low and close to the camera, 1.1 to 1.9 in size. Fixed pseudo-random table. */
const CLOUD_COUNT = 9;
const CLOUD_SLOTS = (() => {
  let seed = 41;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: CLOUD_COUNT }, (_, i) => ({
    model: i % 3 ? 1 : 0,
    x: (rand() - 0.5) * 34,
    z: (rand() - 0.5) * 30,
    y: 6.5 + rand() * 2,
    s: 1.1 + rand() * 0.8,
    speed: 0.15 + rand() * 0.2,
  }));
})();
const WRAP = 22;

function Clouds({ style, still, k }: { style: CloudStyle; still: boolean; k: number }) {
  // Small islands get fewer, smaller clouds so they do not hide the village.
  const count = Math.max(4, Math.min(CLOUD_COUNT, Math.round(CLOUD_COUNT * k)));
  const size = Math.min(1, 0.55 + 0.45 * k);
  const kit = useKit();
  const refs = useRef<(THREE.Group | null)[]>([]);
  const parts = useMemo(() => {
    if (!kit || kit === "failed") return null;
    return CLOUD_MODELS.map((m) => kit.parts(m));
  }, [kit]);

  // Dark clouds use cloned materials so the shared kit materials stay untouched.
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
          c.opacity = style === "dark" ? 0.92 : 0.95;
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

  useFrame((_, dt) => {
    if (still) return;
    const step = Math.min(dt, 0.1);
    CLOUD_SLOTS.forEach((slot, i) => {
      const g = refs.current[i];
      if (!g) return;
      g.position.x += slot.speed * k * step;
      if (g.position.x > WRAP * k) g.position.x = -WRAP * k;
    });
  });

  // Reduced motion: put clouds back at their start positions.
  useLayoutEffect(() => {
    if (!still) return;
    CLOUD_SLOTS.forEach((slot, i) => refs.current[i]?.position.set(slot.x * k, (slot.y - (style === "dark" ? 1.5 : 0)) * k, slot.z * k));
  }, [still, k, style]);

  if (!styled) return null;
  return (
    <group>
      {CLOUD_SLOTS.slice(0, count).map((slot, i) => (
        <group
          key={i}
          ref={(g) => {
            refs.current[i] = g;
          }}
          position={[slot.x * k, (slot.y - (style === "dark" ? 1.5 : 0)) * k, slot.z * k]}
          scale={slot.s * k * size}
        >
          {styled[slot.model]!.map((p, j) => (
            <mesh key={j} geometry={p.geometry} material={p.material} castShadow />
          ))}
        </group>
      ))}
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
      <Clouds style={clouds} still={reduced} k={Math.max(k, 0.6)} />
    </>
  );
}
