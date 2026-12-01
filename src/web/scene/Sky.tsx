import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Ambience, CloudStyle } from "@core/view";
import { CASTLE_MODEL } from "@core/kit";
import { useKit, type Kit, type KitPart } from "./kit";
import { useReducedMotion } from "../state/reducedMotion";
import { CASTLE_HEIGHT_FALLBACK, CLOUD_COUNT, CLOUD_LOOK, CLOUD_NIGHT_EMISSIVE, CLOUD_SHADOW_OPACITY, CLOUD_SHADOW_Y, cloudFrameFor, cloudPlacement, cloudShadowSpot, cloudSlots, moonPosition, moonRadius, type CloudPlacement, type CloudShadowSpot } from "./sceneMath";
import { cloudDawnColor, cloudDawnOpacity, dawnFogRange, dawnLook, dawnSky } from "../state/dawn";
import { getDawn } from "../state/dawnStore";
import { flashBoost } from "./weather";
import { getStormFrame } from "../state/stormFx";
import { cloudParting } from "./rainMath";
import { LightningBolt } from "./LightningBolt";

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

/**
 * The clear colour equals the fog colour in both looks, so the far sea (fully fogged) melts into
 * the sky with no horizon band. The day value sits between the prototype's sky and fog colours.
 */
export const DAY: Look = {
  bg: "#b4d8e3",
  fog: "#b4d8e3",
  sun: "#ffe0b0",
  sunIntensity: 3.0,
  sunPos: [22, 28, 16],
  hemiSky: "#d6ecff",
  hemiGround: "#6a5a3a",
  hemiIntensity: 1.2,
  exposure: 1.05,
};

/** Task 23.18: the cursed night's scene light is 15% lower (sun, hemisphere, fill and rim each x0.85; exposure is unchanged, so lanterns, windows and castle eyes, which do not depend on these lights, stay as bright). */
export const NIGHT_LIGHT_SCALE = 0.85;
export const NIGHT: Look = {
  bg: "#050e10",
  fog: "#050e10",
  sun: "#b8d8d2",
  sunIntensity: 1.7,
  sunPos: [-18, 26, -14],
  hemiSky: "#2b4a50",
  hemiGround: "#050b0a",
  hemiIntensity: 0.544,
  exposure: 0.88,
};

export const lookFor = (a: Ambience): Look => (a === "night" ? NIGHT : DAY);
/** Extra cursed-only light that keeps the night readable. No shadows. Positions are for the prototype island. */
export interface ExtraLight {
  color: string;
  intensity: number;
  pos: readonly [number, number, number];
}
/** Cold blue moonlight from the camera side and above, so roofs keep their (desaturated) colours. */
export const NIGHT_FILL: ExtraLight = { color: "#9db8e6", intensity: 0.765, pos: [8, 30, 22] };
/** Cool rim light from the far side of the island (the camera sits at +z), outlining roofs and walls. */
export const NIGHT_RIM: ExtraLight = { color: "#8fb2e8", intensity: 1.105, pos: [12, 16, -26] };
/** Extra lights per ambience: none by day, so the cozy look is unchanged. */
export const extraLightsFor = (a: Ambience): ExtraLight[] => (a === "night" ? [NIGHT_FILL, NIGHT_RIM] : []);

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

export const CLOUD_SLOTS = cloudSlots(CLOUD_COUNT);
const NO_PARTING = { spread: 1, shrink: 1 };

/** Top of the kit castle model, measured from its geometry; the fallback when the kit is missing. */
export function castleHeightOf(kit: Kit): number {
  if (!kit || kit === "failed") return CASTLE_HEIGHT_FALLBACK;
  let top = 0;
  for (const p of kit.parts(CASTLE_MODEL)) {
    p.geometry.computeBoundingBox();
    top = Math.max(top, p.geometry.boundingBox?.max.y ?? 0);
  }
  return top > 0 ? top : CASTLE_HEIGHT_FALLBACK;
}

/**
 * Clouds drift over the island a bit above the castle top, in lanes that keep the castle and the
 * orb in view from the default camera. No cloud casts a sun shadow: under the full sun a cloud
 * shadow turned whole buildings (the castle first) charcoal. Cozy clouds instead draw a soft, light
 * blob on the ground (CloudShadows). Cursed clouds are dark blue-grey, soft and see-through, cast no
 * shadow at all, and drift faster. Under reduced motion they stay at their start positions.
 */
function Clouds({ style, still, islandRadius, scale, cameraDistance }: { style: CloudStyle; still: boolean; islandRadius: number; scale: number; cameraDistance: number }) {
  const kit = useKit();
  const refs = useRef<(THREE.Group | null)[]>([]);
  const look = CLOUD_LOOK[style];
  const frame = useMemo(() => cloudFrameFor(cameraDistance, castleHeightOf(kit)), [cameraDistance, kit]);
  const scratch = useMemo<CloudPlacement>(() => ({ x: 0, y: 0, z: 0, scale: 0, fade: 0 }), []);
  /** Current base opacity of the style (dawn changes it for dark clouds); each cloud multiplies its fade in. */
  const baseOpacity = useRef(look.opacity);
  const spot = useMemo<CloudShadowSpot>(() => ({ x: 0, z: 0, rx: 0, rz: 0 }), []);
  // The cozy cloud shadows are one InstancedMesh (one draw call for all of them).
  const shadows = useRef<THREE.InstancedMesh>(null);
  const blob = useMemo(() => (style === "white" ? cloudShadowMaterial() : null), [style]);
  useEffect(() => () => {
    blob?.map?.dispose();
    blob?.dispose();
  }, [blob]);
  const parts = useMemo(() => {
    if (!kit || kit === "failed") return null;
    return CLOUD_MODELS.map((m) => kit.parts(m));
  }, [kit]);

  // Cloned materials keep the shared kit materials untouched. One clone set per cloud, so each
  // cloud can fade out on its own at the wrap.
  const styled = useMemo(() => {
    if (!parts) return null;
    return CLOUD_SLOTS.map((slot) =>
      parts[slot.model]!.map((p): KitPart => {
        const mats = Array.isArray(p.material) ? p.material : [p.material];
        const cloned = mats.map((m) => {
          const c = m.clone() as THREE.MeshStandardMaterial;
          if (style === "dark" && c.color) c.color = new THREE.Color(CLOUD_LOOK.dark.color);
          // A share of the colour as emissive keeps the dark clouds blue-grey under the dim night light.
          if (style === "dark" && "emissive" in c) {
            c.emissive = new THREE.Color(CLOUD_LOOK.dark.color);
            c.emissiveIntensity = CLOUD_NIGHT_EMISSIVE;
          }
          c.transparent = true;
          c.opacity = CLOUD_LOOK[style].opacity;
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
    for (let i = 0; i < CLOUD_SLOTS.length; i++) {
      const slot = CLOUD_SLOTS[i]!;
      const g = refs.current[i];
      if (!g) continue;
      const c = cloudPlacement(slot, look, t, islandRadius, scale, frame, scratch);
      // The cursed cloud lanes open up and the clouds shrink as the dawn rises.
      const part = style === "dark" ? cloudParting(getDawn()) : NO_PARTING;
      g.position.set(c.x * part.spread, c.y, c.z);
      g.scale.setScalar(Math.max(c.scale * part.shrink, 1e-4));
      g.visible = c.fade > 0.001;
      const opacity = baseOpacity.current * c.fade;
      const list = styled ? styled[i] : undefined;
      if (list) {
        for (let j = 0; j < list.length; j++) {
          const material = list[j]!.material;
          if (Array.isArray(material)) for (let k = 0; k < material.length; k++) material[k]!.opacity = opacity;
          else material.opacity = opacity;
        }
      }
      const m = shadows.current;
      if (!m) continue;
      cloudShadowSpot(c, DAY.sunPos, spot);
      m.setMatrixAt(i, shadowM.compose(shadowP.set(spot.x, CLOUD_SHADOW_Y, spot.z), NO_TURN, shadowS.set(Math.max(spot.rx, 1e-4), Math.max(spot.rz, 1e-4), 1)));
    }
    if (shadows.current) shadows.current.instanceMatrix.needsUpdate = true;
  };
  // Start every cloud and shadow at its t = 0 place (what the old per-mesh props gave).
  useLayoutEffect(() => {
    if (styled) place(0);
  }, [styled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dark clouds turn warm white and golden with the dawn (the scene value, not the world state).
  const lastDawn = useRef(-1);
  const paintDawn = () => {
    const d = style === "dark" ? getDawn() : 0;
    if (d === lastDawn.current || !styled) return;
    lastDawn.current = d;
    const color = cloudDawnColor(d);
    baseOpacity.current = style === "dark" ? cloudDawnOpacity(d) : CLOUD_LOOK.white.opacity;
    if (style === "dark")
      for (const list of styled)
        for (const p of list)
          for (const m of Array.isArray(p.material) ? p.material : [p.material]) {
            const sm = m as THREE.MeshStandardMaterial;
            if (sm.color) sm.color.set(color);
            if (sm.emissive) sm.emissive.set(color);
          }
    // Opacity (base times each cloud's fade) is applied by `place`.
    if (still) place(0);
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
    <group name="clouds">
      {CLOUD_SLOTS.map((slot, i) => {
        const c = cloudPlacement(slot, look, 0, islandRadius, scale, frame);
        return (
          <group
            key={i}
            ref={(g) => {
              refs.current[i] = g;
            }}
            position={[c.x, c.y, c.z]}
            scale={Math.max(c.scale, 1e-4)}
          >
            {styled[i]!.map((p, j) => (
              <mesh key={j} geometry={p.geometry} material={p.material} renderOrder={2} />
            ))}
          </group>
        );
      })}
      {blob && <instancedMesh ref={shadows} name="cloud-shadow" args={[SHADOW_DISC, blob, CLOUD_SLOTS.length]} renderOrder={1} frustumCulled={false} />}
    </group>
  );
}

const shadowM = new THREE.Matrix4();
const shadowP = new THREE.Vector3();
const shadowS = new THREE.Vector3();
const NO_TURN = new THREE.Quaternion();
/** Unit disc lying on the ground plane, for the cozy cloud shadows. */
const SHADOW_DISC = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);

/** Soft, light shadow blob: a radial alpha falling from CLOUD_SHADOW_OPACITY at the centre to 0. */
function cloudShadowMaterial(): THREE.MeshBasicMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,0.7)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const map = new THREE.CanvasTexture(canvas);
  return new THREE.MeshBasicMaterial({ color: "#1f3a24", alphaMap: map, transparent: true, opacity: CLOUD_SHADOW_OPACITY, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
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
  const position = moonPosition(islandRadius, scale);
  return <group position={position} name="moon">
    <sprite scale={[4.8 * scale, 4.8 * scale, 1]}><spriteMaterial map={halo} color="#b9d9d3" transparent opacity={0.7} depthWrite={false} /></sprite>
    <mesh><sphereGeometry args={[moonRadius(scale), 24, 16]} /><meshBasicMaterial color="#d4e5dd" toneMapped={false} /></mesh>
  </group>;
}

export interface SkyProps {
  ambience: Ambience;
  clouds: CloudStyle;
  /** Island radius in tiles; scales the sun, shadow bounds and clouds with the island. */
  islandRadius: number;
  /** Distance from the camera to the island centre; scales the fog. */
  cameraDistance?: number;
  /** Cursed, unfinished view: lightning may strike. */
  storm?: boolean;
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

/** Scratch values for the per-frame ease, so the frame loop allocates nothing. */
const TMP_COLOR = new THREE.Color();
const TMP_VEC = new THREE.Vector3();
/** Cold blue-white the hemisphere sky colour leans toward during a flash. */
const COLD_FLASH = new THREE.Color("#c9dcff");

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
export function Sky({ ambience, clouds, islandRadius, cameraDistance = REFERENCE_DISTANCE, storm = false }: SkyProps) {
  const reduced = useReducedMotion();
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const lightning = useRef<THREE.DirectionalLight>(null);
  const flashed = useRef(false);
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

  useFrame((_, dt) => {
    // The shared storm frame: a flash (or, under reduced motion, a soft glow) from the side of the bolt.
    const sf = getStormFrame();
    const flash = storm && ambience === "night" ? sf.flash : 0;
    const boost = flashBoost(flash);
    if (lightning.current) {
      lightning.current.intensity = boost.light;
      lightning.current.position.set(sf.dirX * 18 * k, 14 * k, sf.dirZ * 18 * k);
    }
    step(dt);
    // A strike adds a brief cold boost on top of the eased look. The next frame's `apply` resets it.
    if (flash > 0 || flashed.current) {
      const c = cur.current;
      if (hemi.current) {
        hemi.current.intensity = c.hI + boost.hemi;
        hemi.current.color.copy(c.hs).lerp(COLD_FLASH, boost.tint);
      }
      gl.toneMappingExposure = c.exposure * boost.exposure;
      flashed.current = flash > 0;
    }
  });

  const step = (dt: number) => {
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
    c.bg.lerp(TMP_COLOR.set(look.bg), e);
    c.fog.lerp(TMP_COLOR.set(look.fog), e);
    c.sun.lerp(TMP_COLOR.set(look.sun), e);
    c.sunI += (look.sunIntensity - c.sunI) * e;
    c.pos.lerp(TMP_VEC.set(look.sunPos[0], look.sunPos[1], look.sunPos[2]).multiplyScalar(k), e);
    c.hs.lerp(TMP_COLOR.set(look.hemiSky), e);
    c.hg.lerp(TMP_COLOR.set(look.hemiGround), e);
    c.hI += (look.hemiIntensity - c.hI) * e;
    c.exposure += (look.exposure - c.exposure) * e;
    c.near += (range[0] - c.near) * e;
    c.far += (range[1] - c.far) * e;
    c.dawn = d;
    apply(c);
  };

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
      {extraLightsFor(ambience).map((l, i) => (
        <directionalLight key={i} position={[l.pos[0] * k, l.pos[1] * k, l.pos[2] * k]} color={l.color} intensity={l.intensity} />
      ))}
      {ambience === "night" && <Moon islandRadius={islandRadius} scale={k} />}
      {ambience === "night" && <directionalLight ref={lightning} position={[8 * k, 18 * k, 5 * k]} color="#cfe0ff" intensity={0} />}
      {ambience === "night" && <LightningBolt islandRadius={islandRadius} />}
      <Clouds style={clouds} still={reduced} islandRadius={islandRadius} scale={k} cameraDistance={cameraDistance} />
    </>
  );
}
