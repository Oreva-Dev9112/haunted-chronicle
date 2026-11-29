import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Ambience, CloudStyle } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { useReducedMotion } from "../state/reducedMotion";
import { CLOUD_OPACITY, cloudPlacement, cloudScale, cloudSlots } from "./sceneMath";
import { cloudDawnColor, cloudDawnOpacity, dawnFogRange, dawnLook, dawnSky } from "../state/dawn";
import { getDawn } from "../state/dawnStore";
import { lightningLevel } from "./weather";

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
  bg: "#061012",
  fog: "#0a1717",
  sun: "#b8d8d2",
  sunIntensity: 2.15,
  sunPos: [-18, 26, -14],
  hemiSky: "#31565b",
  hemiGround: "#07110f",
  hemiIntensity: 0.72,
  exposure: 0.92,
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

  // Dark clouds turn warm white and golden with the dawn (the scene value, not the world state).
  const lastDawn = useRef(-1);
  const paintDawn = () => {
    const d = style === "dark" ? getDawn() : 0;
    if (d === lastDawn.current || !styled) return;
    lastDawn.current = d;
    const color = d > 0 ? cloudDawnColor(d) : "#3a3644";
    const opacity = style === "dark" ? cloudDawnOpacity(d) : CLOUD_OPACITY.day;
    for (const list of styled)
      for (const p of list)
        for (const m of Array.isArray(p.material) ? p.material : [p.material]) {
          const sm = m as THREE.MeshStandardMaterial;
          if (style === "dark" && sm.color) sm.color.set(color);
          sm.opacity = opacity;
        }
  };
  useLayoutEffect(() => {
    lastDawn.current = -1;
    paintDawn();
  }, [styled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drift is the elapsed time; under reduced motion the clouds stay at their start positions.
  useFrame(({ clock }) => {
    paintDawn();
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

function Moon({ islandRadius, scale }: { islandRadius: number; scale: number }) {
  const halo = useMemo(() => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(64, 64, 10, 64, 64, 62);
      gradient.addColorStop(0, "rgba(205,232,225,.55)"); gradient.addColorStop(0.3, "rgba(160,205,198,.22)"); gradient.addColorStop(1, "rgba(120,180,176,0)");
      context.fillStyle = gradient; context.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; return texture;
  }, []);
  useEffect(() => () => halo.dispose(), [halo]);
  const position: [number, number, number] = [-islandRadius * 0.72, 10.5 * Math.max(scale, 0.8), -islandRadius * 0.82];
  return <group position={position} name="moon">
    <sprite scale={[4.8 * scale, 4.8 * scale, 1]}><spriteMaterial map={halo} color="#b9d9d3" transparent opacity={0.7} depthWrite={false} /></sprite>
    <mesh><sphereGeometry args={[0.8 * scale, 24, 16]} /><meshBasicMaterial color="#d4e5dd" toneMapped={false} /></mesh>
  </group>;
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
  near: number;
  far: number;
  /** Sky gradient colours, used while the dawn is above 0. */
  skyTop: THREE.Color;
  skyBottom: THREE.Color;
  dawn: number;
}

const curOf = (l: Look, k: number, dawn: number, range: readonly [number, number]): Cur => {
  const sky = dawnSky(NIGHT.bg, dawn);
  return {
    near: range[0],
    far: range[1],
    skyTop: new THREE.Color(sky.top),
    skyBottom: new THREE.Color(sky.bottom),
    dawn,
    bg: new THREE.Color(l.bg),
    fog: new THREE.Color(l.fog),
    sun: new THREE.Color(l.sun),
    sunI: l.sunIntensity,
    pos: new THREE.Vector3(...l.sunPos).multiplyScalar(k),
    hs: new THREE.Color(l.hemiSky),
    hg: new THREE.Color(l.hemiGround),
    hI: l.hemiIntensity,
    exposure: l.exposure,
  };
};

/** The finish dawn only changes the night look; the day look is never touched by it. */
const dawnFor = (a: Ambience): number => (a === "night" ? getDawn() : 0);
const lookAt = (a: Ambience, dawn: number): Look => (a === "night" ? dawnLook(NIGHT, dawn) : DAY);
const rangeAt = (a: Ambience, dawn: number, base: readonly [number, number]): [number, number] => (a === "night" ? dawnFogRange(base, dawn) : [base[0], base[1]]);

/**
 * Sun (shadow casting, 2048 map), hemisphere light, fog, background, tone-mapping exposure and
 * drifting clouds. Cozy day or cursed night. Reduced motion cuts straight to the target; otherwise
 * values ease over about a second (no flash). While the cursed look dawns (the finish moment) the
 * look follows the dawn value directly: a warm low sun, a peach to blue sky and fog that lifts.
 */
export function Sky({ ambience, clouds, islandRadius, cameraDistance = REFERENCE_DISTANCE }: SkyProps) {
  const reduced = useReducedMotion();
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const lightning = useRef<THREE.DirectionalLight>(null);
  const base = fogRange(cameraDistance);
  const [near, far] = base;
  const k = Math.max(islandRadius, 1) / 9;
  const d0 = dawnFor(ambience);
  const target = lookAt(ambience, d0);

  const fog = useMemo(() => new THREE.Fog(target.fog, near, far), []); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = useRef<Cur>(curOf(target, k, d0, rangeAt(ambience, d0, base)));
  const fresh = useRef(true);
  const lastDawn = useRef(d0);

  // Warm gradient sky for the dawn, painted on a tiny canvas.
  const gradient = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 256;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { canvas, texture };
  }, []);
  useEffect(() => () => gradient.texture.dispose(), [gradient]);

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
    fog.near = c.near;
    fog.far = c.far;
    if (c.dawn > 0) {
      const ctx = gradient.canvas.getContext("2d");
      if (ctx) {
        const g = ctx.createLinearGradient(0, 0, 0, gradient.canvas.height);
        g.addColorStop(0, c.skyTop.getStyle());
        g.addColorStop(1, c.skyBottom.getStyle());
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, gradient.canvas.width, gradient.canvas.height);
        gradient.texture.needsUpdate = true;
        scene.background = gradient.texture;
      } else scene.background = c.bg;
    } else scene.background = c.bg;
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
    const [n, f] = rangeAt(ambience, dawnFor(ambience), [near, far]);
    fog.near = n;
    fog.far = f;
    cur.current.near = n;
    cur.current.far = f;
  }, [fog, near, far, ambience]);

  // Reduced motion (or first paint): cut straight to the target values with no transition.
  useLayoutEffect(() => {
    if (!reduced && !fresh.current) return;
    fresh.current = false;
    const d = dawnFor(ambience);
    lastDawn.current = d;
    cur.current = curOf(lookAt(ambience, d), k, d, rangeAt(ambience, d, [near, far]));
    apply(cur.current);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(({ clock }, dt) => {
    if (lightning.current) lightning.current.intensity = lightningLevel(clock.elapsedTime, ambience === "night", reduced);
    const d = dawnFor(ambience);
    const look = lookAt(ambience, d);
    const range = rangeAt(ambience, d, [near, far]);
    // The dawn value already eases over seconds (or cuts under reduced motion): follow it exactly.
    if (d !== lastDawn.current) {
      lastDawn.current = d;
      cur.current = curOf(look, k, d, range);
      apply(cur.current);
      return;
    }
    if (reduced) return;
    // Otherwise ease toward the target: a slow fade, never a flash.
    const c = cur.current;
    const e = 1 - Math.exp(-Math.min(dt, 0.1) * 2.5);
    c.bg.lerp(new THREE.Color(look.bg), e);
    c.fog.lerp(new THREE.Color(look.fog), e);
    c.sun.lerp(new THREE.Color(look.sun), e);
    c.sunI += (look.sunIntensity - c.sunI) * e;
    c.pos.lerp(new THREE.Vector3(...look.sunPos).multiplyScalar(k), e);
    c.hs.lerp(new THREE.Color(look.hemiSky), e);
    c.hg.lerp(new THREE.Color(look.hemiGround), e);
    c.hI += (look.hemiIntensity - c.hI) * e;
    c.exposure += (look.exposure - c.exposure) * e;
    c.near += (range[0] - c.near) * e;
    c.far += (range[1] - c.far) * e;
    c.dawn = d;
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
      {ambience === "night" && <Moon islandRadius={islandRadius} scale={k} />}
      {ambience === "night" && <directionalLight ref={lightning} position={[8 * k, 18 * k, 5 * k]} color="#ccecea" intensity={0} />}
      <Clouds style={clouds} still={reduced} islandRadius={islandRadius} scale={k} />
    </>
  );
}
