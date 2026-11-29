import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SCENERY_MODELS, deriveScenery, resolveTreeModels, tileHeight } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { NIGHT_DARK } from "./tint";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { useReducedMotion } from "../state/reducedMotion";

interface Placed {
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

function ModelGroup({ index, items, fallback, cast = true, tint, scale, grounded = true }: { index: number; items: Placed[]; fallback: KitPart; cast?: boolean; tint?: THREE.Color; scale?: number; grounded?: boolean }) {
  const kit = useKit();
  if (items.length === 0 || kit === null) return null;
  const parts = kit !== "failed" ? kit.parts(index) : [];
  const use = parts.length > 0 ? parts : [fallback];
  return (
    <>
      {use.map((p, i) => (
        <PlacedInstances key={i} part={p} items={items} cast={cast} tint={tint} scale={scale} grounded={grounded} />
      ))}
    </>
  );
}

/** Radius of the open water plane around the island. Fog hides its rim long before the camera far plane. */
const HORIZON_RADIUS = 700;

/**
 * Open water beyond the hex water ring. Without it the ring's stair-stepped outline shows against
 * the sky. The plane reuses the kit's water material and the UV of a water top face, so its colour,
 * lighting and night tint match the ring exactly, and fog fades it into the sky colour.
 */
export function WaterHorizon({ tint }: { tint?: THREE.Color }) {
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
    return { geometry, material, y: best.y - 0.05 };
  }, [kit]);

  const material = useMemo(() => {
    if (!made) return null;
    const m = made.material.clone() as THREE.MeshStandardMaterial;
    if (tint && m.color) m.color.multiply(tint);
    return m;
  }, [made, tint]);

  useEffect(
    () => () => {
      made?.geometry.dispose();
      made?.material.dispose();
    },
    [made],
  );
  useEffect(() => () => material?.dispose(), [material]);

  if (!made || !material) return null;
  return <mesh geometry={made.geometry} material={material} position={[0, made.y, 0]} receiveShadow />;
}

/** Trees, hills, rocks, fences, and the water ring (req 6.1, 18.1). */
export function Scenery({ view }: { view: VillageViewModel }) {
  const reduced = useReducedMotion();
  const waterRef = useRef<THREE.Group>(null);

  const scenery = useMemo(() => {
    const tiles = new Map<string, Tile>(view.citizens.map((c) => [c.path, c.tile]));
    const anchors = new Map<string, Tile>(view.districts.map((d) => [d.id, d.seedAnchor]));
    return deriveScenery({ tiles, anchors }, view.tombstones.map((t) => t.tile));
  }, [view.citizens, view.districts, view.tombstones]);

  const byModel = useMemo(() => {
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
  }, [scenery, view.deadTrees, view.districts]);

  const dawn = useDawnSelector(quantiseDawn);
  const tint = useMemo(() => (view.ambience === "night" ? new THREE.Color(dawnTint(NIGHT_DARK, dawn)) : undefined), [view.ambience, dawn]);
  const horizonTint = useMemo(() => {
    const color = tint ? tint.clone() : new THREE.Color("#6f8290");
    return color.multiplyScalar(0.72);
  }, [tint]);
  const deadModels = useMemo(() => new Set<number>(SCENERY_MODELS.deadTrees), []);

  const water = useMemo<Placed[]>(() => scenery.water.map((tile) => ({ tile, rotation: 0 })), [scenery]);

  useFrame(({ clock }) => {
    const g = waterRef.current;
    if (!g) return;
    g.position.y = reduced ? 0 : Math.sin(clock.elapsedTime * 0.8) * 0.04;
  });

  return (
    <group>
      {[...byModel].map(([model, items]) => (
        <ModelGroup key={model} index={model} items={items} fallback={FALLBACK} tint={tint} scale={deadModels.has(model) ? DEAD_TREE_SCALE : 1} />
      ))}
      <group ref={waterRef}>
        <WaterHorizon tint={horizonTint} />
        <ModelGroup index={SCENERY_MODELS.water} items={water} fallback={WATER_FALLBACK} cast={false} tint={tint} grounded={false} />
      </group>
    </group>
  );
}
