import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SCENERY_MODELS, WATER_RING_WIDTH, deriveScenery, resolveTreeModels, tileHeight } from "@core/scenery";
import { fitCamera } from "./camera";
import { fogRange } from "./Sky";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { NIGHT_DARK } from "./tint";
import { dawnTint, easeDawn, quantiseDawn } from "../state/dawn";
import { getDawn, useDawnSelector } from "../state/dawnStore";
import { horizonFadeRange } from "./horizonFade";
import { useReducedMotion } from "../state/reducedMotion";
import { SHORE_COLOR, SHORE_OPACITY, WATER_SHIMMER_AMPLITUDE, shorelineArrays } from "./sceneMath";
import { TREE_SWAY, TREE_SWAY_SPEED, WATER_RIPPLE_AMPLITUDE } from "./lifeMath";
import { newWind, windAt, windMood } from "./wind";

export interface Placed {
  tile: Tile;
  rotation: number;
}

const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(0.6, 0.6, 0.6).translate(0, 0.3, 0),
  material: new THREE.MeshStandardMaterial({ color: "#5a7a3a" }),
};
const WATER_FALLBACK: KitPart = {
  geometry: new THREE.CylinderGeometry(HEX_SIZE, HEX_SIZE, 1, 6).rotateY(Math.PI / 6).translate(0, -0.5, 0),
  material: new THREE.MeshStandardMaterial({ color: "#3a78a8" }),
};

/** Normalize the tall Halloween dead-tree models to the living tree height. */
export const DEAD_TREE_SCALE = 0.3;

function PlacedInstances({ part, items, cast = true, tint, scale = 1, grounded = true }: { part: KitPart; items: Placed[]; cast?: boolean; tint?: THREE.Color; scale?: number; grounded?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    items.forEach((it, i) => {
      const [x, z] = tileToWorld(it.tile);
      q.setFromAxisAngle(up, (it.rotation * Math.PI) / 3);
      m.compose(new THREE.Vector3(x, grounded ? tileHeight(it.tile) : 0, z), q, new THREE.Vector3(scale, scale, scale));
      mesh.setMatrixAt(i, m);
      if (tint) mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, tint, scale, grounded]);
  return <instancedMesh key={`${items.length}${tint ? "c" : "n"}`} ref={ref} castShadow={cast} receiveShadow args={[part.geometry, part.material as THREE.Material, items.length]} />;
}

function ModelGroup({ index, items, fallback, cast = true, tint, scale, grounded = true, sway = false }: { index: number; items: Placed[]; fallback: KitPart; cast?: boolean; tint?: THREE.Color; scale?: number; grounded?: boolean; sway?: boolean }) {
  const kit = useKit();
  // Swaying trees get their own patched material clones (kit materials are shared with other models).
  const use = useMemo<KitPart[]>(() => {
    if (kit === null) return [];
    const parts = kit !== "failed" ? kit.parts(index) : [];
    const base = parts.length > 0 ? parts : [fallback];
    if (!sway) return base;
    return base.map((p) => {
      p.geometry.computeBoundingBox();
      const height = p.geometry.boundingBox?.max.y ?? 1;
      return { geometry: p.geometry, material: Array.isArray(p.material) ? p.material.map((m) => patchTree(m.clone(), height)) : patchTree(p.material.clone(), height) };
    });
  }, [kit, index, fallback, sway]);
  useEffect(
    () => () => {
      if (sway) for (const p of use) for (const m of Array.isArray(p.material) ? p.material : [p.material]) m.dispose();
    },
    [use, sway],
  );
  if (items.length === 0 || use.length === 0) return null;
  return (
    <>
      {use.map((p, i) => (
        <PlacedInstances key={i} part={p} items={items} cast={cast} tint={tint} scale={scale} grounded={grounded} />
      ))}
    </>
  );
}

/** Radius of the open water plane around the island. Fog hides its rim long before the camera far plane. */
export const HORIZON_RADIUS = 700;

/**
 * Scale of the open-sea disc for an island, so its rim always lies at least twice the fog's far
 * distance out (fully fogged, so the sea melts into the sky). Beyond the camera far plane the clear
 * colour shows, which equals the fog colour.
 */
export function horizonScaleFor(islandRadius: number): number {
  const far = fogRange(fitCamera(islandRadius + WATER_RING_WIDTH - 0.5).distance)[1];
  return Math.max(1, (2 * far) / HORIZON_RADIUS);
}

/** One time uniform shared by every patched water material; set once per frame (0 under reduced motion). */
const WATER_TIME = { value: 0 };

/**
 * Adds a gentle shimmer to a cloned kit water material: the diffuse colour is scaled by
 * 1 + waterShimmer(x, z, t) (see sceneMath.ts), using world x/z so the ring and the open sea match.
 */
export function patchWater(material: THREE.Material): THREE.Material {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = WATER_TIME;
    shader.vertexShader =
      "varying vec2 vHcWater;\n" +
      shader.vertexShader.replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
  vec4 hcWater = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
  hcWater = instanceMatrix * hcWater;
  #endif
  vHcWater = ( modelMatrix * hcWater ).xz;`,
      );
    shader.fragmentShader =
      "uniform float uWaterTime;\nvarying vec2 vHcWater;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
  {
    vec2 p = vHcWater;
    float t = uWaterTime;
    float s = sin(p.x * 0.9 + t * 0.6) * sin(p.y * 0.7 - t * 0.45) + 0.5 * sin((p.x + p.y) * 1.6 + t * 0.9);
    diffuseColor.rgb *= 1.0 + ${WATER_SHIMMER_AMPLITUDE.toFixed(4)} * s / 1.5;
    // Small moving ripples (waterRipple in lifeMath.ts).
    float rip = sin(p.x * 3.1 + p.y * 2.3 - t * 1.7) * sin(p.x * -2.2 + p.y * 3.7 + t * 1.3);
    diffuseColor.rgb *= 1.0 + ${WATER_RIPPLE_AMPLITUDE.toFixed(4)} * rip;
  }`,
      );
  };
  material.customProgramCacheKey = () => "hc-water";
  return material;
}

/** 1 at night, eased to 0 by the dawn: how much the cursed open sea melts into the fog (sky) colour. Set once per frame. */
const HORIZON_NIGHT = { value: 1 };

/**
 * Cursed open sea only: past the water ring the lit sea fades to the fog colour, which equals the sky,
 * instead of staying a pale moonlit band (the linear fog only reaches the sky colour at 100 units).
 * Chains after patchWater (it reuses its world x/z varying `vHcWater`).
 */
export function patchHorizonNight(material: THREE.Material, start: number, end: number): THREE.Material {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uHorizonNight = HORIZON_NIGHT;
    shader.fragmentShader =
      "uniform float uHorizonNight;\n" +
      shader.fragmentShader.replace(
        "#include <fog_fragment>",
        `#include <fog_fragment>
  #ifdef USE_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, uHorizonNight * smoothstep( ${start.toFixed(2)}, ${end.toFixed(2)}, length( vHcWater ) ) );
  #endif`,
      );
  };
  material.customProgramCacheKey = () => `hc-water-horizon-${start.toFixed(2)}-${end.toFixed(2)}`;
  return material;
}

/** One time uniform for every swaying tree material; 0 under reduced motion, so trees stand still. */
const TREE_TIME = { value: 0 };
/** Shared wind strength at the island centre (treeSway's `strength`); 1 under reduced motion (still trees as before). */
const TREE_WIND = { value: 1 };
const TREE_WIND_SAMPLE = newWind();

/**
 * Gentle tree sway (treeSway in lifeMath.ts): vertices move sideways by height squared, so the trunk
 * base never moves. The phase comes from the instance position, so neighbouring trees differ.
 */
export function patchTree(material: THREE.Material, height: number): THREE.Material {
  const h = Math.max(height, 0.01).toFixed(3);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = TREE_TIME;
    shader.uniforms.uTreeWind = TREE_WIND;
    shader.vertexShader =
      "uniform float uTreeTime;\nuniform float uTreeWind;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
  {
    float hcH = clamp(position.y / ${h}, 0.0, 1.0);
    vec2 hcBase = vec2(0.0);
    #ifdef USE_INSTANCING
    hcBase = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
    #endif
    float hcSway = ${TREE_SWAY.toFixed(4)} * uTreeWind * ${h} * hcH * hcH * sin(uTreeTime * ${TREE_SWAY_SPEED.toFixed(3)} + hcBase.x * 0.37 + hcBase.y * 0.61);
    transformed.x += hcSway;
    transformed.z += hcSway * 0.6;
  }`,
      );
  };
  material.customProgramCacheKey = () => `hc-tree-${h}`;
  return material;
}

/** Feather for the shoreline band: opaque at the land edge (u = 0), gone at SHORE_WIDTH out (u = 1). */
function shoreAlpha(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const a = Math.round(255 * (1 - u) ** 1.6);
    data.set([a, a, a, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** A light band of shallow water around the land outline, soft at its outer edge. */
function Shoreline({ islandRadius, night }: { islandRadius: number; night: boolean }) {
  const alpha = useMemo(shoreAlpha, []);
  const geometry = useMemo(() => {
    const arrays = shorelineArrays(islandRadius);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(arrays.uvs, 2));
    const normals = new Float32Array(arrays.positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
    g.computeBoundingSphere();
    return g;
  }, [islandRadius]);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: SHORE_COLOR, alphaMap: alpha, transparent: true, opacity: SHORE_OPACITY, depthWrite: false, roughness: 0.6, metalness: 0 }),
    [alpha],
  );
  useEffect(() => { material.color.set(night ? SHORE_NIGHT_COLOR : SHORE_COLOR); }, [material, night]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => { material.dispose(); alpha.dispose(); }, [material, alpha]);
  if (geometry.getIndex()!.count === 0) return null;
  return <mesh name="shoreline" geometry={geometry} material={material} receiveShadow renderOrder={1} />;
}

/** Shoreline colour at night: the same band, dimmed to the moonlit water. */
export const SHORE_NIGHT_COLOR = "#4f6d6b";

/**
 * Open water beyond the hex water ring. Without it the ring's stair-stepped outline shows against
 * the sky. The plane reuses the kit's water material and the UV of a water top face, so its colour,
 * lighting and night tint match the ring exactly, and fog fades it into the sky colour.
 */
export function WaterHorizon({ tint, islandRadius = 9 }: { tint?: THREE.Color; islandRadius?: number }) {
  const kit = useKit();
  const made = useMemo(() => {
    if (!kit || kit === "failed") return null;
    let best: { uv: [number, number]; y: number; material: THREE.Material } | null = null;
    for (const p of kit.parts(SCENERY_MODELS.water)) {
      const pos = p.geometry.getAttribute("position");
      const nor = p.geometry.getAttribute("normal");
      const uv = p.geometry.getAttribute("uv");
      if (!pos || !nor || !uv) continue;
      const material = Array.isArray(p.material) ? p.material[0]! : p.material;
      for (let i = 0; i < pos.count; i++) {
        if (nor.getY(i) < 0.9) continue;
        if (!best || pos.getY(i) > best.y) best = { uv: [uv.getX(i), uv.getY(i)], y: pos.getY(i), material };
      }
    }
    if (!best) return null;
    const geometry = new THREE.CircleGeometry(HORIZON_RADIUS, 64).rotateX(-Math.PI / 2);
    const count = geometry.getAttribute("position").count;
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = best.uv[0];
      uvs[i * 2 + 1] = best.uv[1];
    }
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    const material = best.material.clone() as THREE.MeshStandardMaterial;
    // Just under the ring tops, so the ring's hex outline leaves no visible step.
    return { geometry, material, y: best.y - 0.01 };
  }, [kit]);

  const material = useMemo(() => {
    if (!made) return null;
    const m = made.material.clone() as THREE.MeshStandardMaterial;
    if (tint && m.color) m.color.multiply(tint);
    patchWater(m);
    // Cursed only (a tint exists only at night): the Cozy sea is unchanged and still fades with its fog.
    if (tint) {
      const [a, b] = horizonFadeRange(islandRadius);
      patchHorizonNight(m, a, b);
    }
    return m;
  }, [made, tint, islandRadius]);

  useEffect(
    () => () => {
      made?.geometry.dispose();
      made?.material.dispose();
    },
    [made],
  );
  useEffect(() => () => material?.dispose(), [material]);

  if (!made || !material) return null;
  const s = horizonScaleFor(islandRadius);
  return <mesh geometry={made.geometry} material={material} position={[0, made.y, 0]} scale={[s, 1, s]} receiveShadow />;
}

/** The hex water ring with the shimmer patch. Materials are cloned once per kit load. */
function WaterRing({ items, tint }: { items: Placed[]; tint?: THREE.Color }) {
  const kit = useKit();
  const parts = useMemo<KitPart[]>(() => {
    if (kit === null) return [];
    const source = kit !== "failed" ? kit.parts(SCENERY_MODELS.water) : [];
    return (source.length > 0 ? source : [WATER_FALLBACK]).map((p) => ({
      geometry: p.geometry,
      material: Array.isArray(p.material) ? p.material.map((m) => patchWater(m.clone())) : patchWater(p.material.clone()),
    }));
  }, [kit]);
  useEffect(
    () => () => {
      for (const p of parts) for (const m of Array.isArray(p.material) ? p.material : [p.material]) m.dispose();
    },
    [parts],
  );
  if (items.length === 0) return null;
  return (
    <>
      {parts.map((p, i) => (
        <PlacedInstances key={i} part={p} items={items} cast={false} tint={tint} grounded={false} />
      ))}
    </>
  );
}

type ViewScenery = ReturnType<typeof deriveScenery>;
/** Pure: the derived scenery (trees, hills, rocks, water tiles) of a view. */
export function deriveViewScenery(view: Pick<VillageViewModel, "citizens" | "districts" | "tombstones">): ViewScenery {
  const tiles = new Map<string, Tile>(view.citizens.map((c) => [c.path, c.tile]));
  const anchors = new Map<string, Tile>(view.districts.map((d) => [d.id, d.seedAnchor]));
  return deriveScenery({ tiles, anchors }, view.tombstones.map((t) => t.tile));
}
/** Pure: scenery items grouped by kit model (one InstancedMesh per kit part per model). */
export function sceneryByModel(scenery: ViewScenery, view: Pick<VillageViewModel, "districts" | "deadTrees">): Map<number, Placed[]> {
  const map = new Map<number, Placed[]>();
  const items = resolveTreeModels(
    scenery.items,
    view.districts.map((d) => ({ id: d.id, dark: d.dark, sick: d.redGlow, freed: d.decor !== null })),
    view.deadTrees,
  );
  for (const it of items) {
    const list = map.get(it.model) ?? [];
    list.push({ tile: it.tile, rotation: it.rotation });
    map.set(it.model, list);
  }
  return map;
}
/** Trees, hills, rocks, fences, and the water ring (req 6.1, 18.1). */
export function Scenery({ view }: { view: VillageViewModel }) {
  const reduced = useReducedMotion();
  const waterRef = useRef<THREE.Group>(null);

  const scenery = useMemo(() => deriveViewScenery(view), [view.citizens, view.districts, view.tombstones]);
  const byModel = useMemo(() => sceneryByModel(scenery, view), [scenery, view.deadTrees, view.districts]);

  const dawn = useDawnSelector(quantiseDawn);
  const tint = useMemo(() => (view.ambience === "night" ? new THREE.Color(dawnTint(NIGHT_DARK, dawn)) : undefined), [view.ambience, dawn]);
  // The open sea uses exactly the ring's tint (none by day), so the ring's outline never shows over a darker plane.
  const horizonTint = tint;
  const deadModels = useMemo(() => new Set<number>(SCENERY_MODELS.deadTrees), []);
  const treeModels = useMemo(() => new Set<number>([...SCENERY_MODELS.trees, ...SCENERY_MODELS.deadTrees]), []);

  const water = useMemo<Placed[]>(() => scenery.water.map((tile) => ({ tile, rotation: 0 })), [scenery]);

  useFrame(({ clock }) => {
    WATER_TIME.value = reduced ? 0 : clock.elapsedTime;
    HORIZON_NIGHT.value = view.ambience === "night" ? 1 - easeDawn(getDawn()) : 0;
    TREE_TIME.value = reduced ? 0 : clock.elapsedTime;
    TREE_WIND.value = reduced ? 1 : windAt(clock.elapsedTime * 1000, 0, 0, windMood(view.ambience), false, TREE_WIND_SAMPLE).strength;
    const g = waterRef.current;
    if (!g) return;
    g.position.y = reduced ? 0 : Math.sin(clock.elapsedTime * 0.8) * 0.04;
  });

  return (
    <group name="scenery">
      {[...byModel].map(([model, items]) => (
        <ModelGroup key={model} index={model} items={items} fallback={FALLBACK} tint={tint} scale={deadModels.has(model) ? DEAD_TREE_SCALE : 1} sway={treeModels.has(model)} />
      ))}
      <group ref={waterRef} name="water">
        <WaterHorizon tint={horizonTint} islandRadius={scenery.islandRadius} />
        <WaterRing items={water} tint={tint} />
        <Shoreline islandRadius={scenery.islandRadius} night={view.ambience === "night"} />
      </group>
    </group>
  );
}
