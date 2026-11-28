import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SCENERY_MODELS, deriveScenery } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type KitPart } from "./kit";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { NIGHT_DARK } from "./tint";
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

/** Dead trees are modelled large; the prototype draws them at about a quarter size. */
export const DEAD_TREE_SCALE = 0.26;

function PlacedInstances({ part, items, cast = true, tint, scale = 1 }: { part: KitPart; items: Placed[]; cast?: boolean; tint?: THREE.Color; scale?: number }) {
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
      m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(scale, scale, scale));
      mesh.setMatrixAt(i, m);
      if (tint) mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, tint, scale]);
  return <instancedMesh key={`${items.length}${tint ? "c" : "n"}`} ref={ref} castShadow={cast} receiveShadow args={[part.geometry, part.material as THREE.Material, items.length]} />;
}

function ModelGroup({ index, items, fallback, cast = true, tint, scale }: { index: number; items: Placed[]; fallback: KitPart; cast?: boolean; tint?: THREE.Color; scale?: number }) {
  const kit = useKit();
  if (items.length === 0 || kit === null) return null;
  const parts = kit !== "failed" ? kit.parts(index) : [];
  const use = parts.length > 0 ? parts : [fallback];
  return (
    <>
      {use.map((p, i) => (
        <PlacedInstances key={i} part={p} items={items} cast={cast} tint={tint} scale={scale} />
      ))}
    </>
  );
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
    for (const it of scenery.items) {
      const model = view.deadTrees && it.deadModel !== undefined ? it.deadModel : it.model;
      const list = map.get(model) ?? [];
      list.push({ tile: it.tile, rotation: it.rotation });
      map.set(model, list);
    }
    return map;
  }, [scenery, view.deadTrees]);

  const tint = useMemo(() => (view.ambience === "night" ? new THREE.Color(NIGHT_DARK) : undefined), [view.ambience]);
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
        <ModelGroup index={SCENERY_MODELS.water} items={water} fallback={WATER_FALLBACK} cast={false} tint={tint} />
      </group>
    </group>
  );
}
