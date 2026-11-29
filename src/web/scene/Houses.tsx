import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CASTLE_MODEL, modelFor } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import { tileHeight } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { castleNightTints, houseNightTints, tileKey } from "./tint";

export interface HousePlacement {
  path: string;
  tile: Tile;
}

/** Pure: kit index -> placements, for every Citizen in the view plus the Castle at the centre. */
export function buildHouseGroups(view: Pick<VillageViewModel, "citizens">): Map<number, HousePlacement[]> {
  const byDistrict = new Map<string, { path: string; seed: number }[]>();
  for (const c of view.citizens) {
    const list = byDistrict.get(c.districtId) ?? [];
    list.push({ path: c.path, seed: c.seed });
    byDistrict.set(c.districtId, list);
  }
  const groups = new Map<number, HousePlacement[]>();
  for (const c of view.citizens) {
    // Non-normal houses (scaffold, half-built, broken) are drawn by HouseStates.
    if ((c.houseState ?? "normal") !== "normal") continue;
    const model = modelFor(c.districtId, c, byDistrict.get(c.districtId) ?? []);
    const list = groups.get(model) ?? [];
    list.push({ path: c.path, tile: c.tile });
    groups.set(model, list);
  }
  return groups;
}

/** Pure: the Castle placement (always kit model 22, at the centre tile). */
export function castlePlacement(): { model: number; tile: Tile } {
  return { model: CASTLE_MODEL, tile: CASTLE_TILE };
}

const WHITE = new THREE.Color("#ffffff");
const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  material: new THREE.MeshStandardMaterial({ color: "#c9a27a" }),
};
const CASTLE_FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(2, 2, 2).translate(0, 1, 0),
  material: new THREE.MeshStandardMaterial({ color: "#9a8f86" }),
};

function ModelInstances({ part, tiles, tints }: { part: KitPart; tiles: Tile[]; tints?: Map<string, THREE.Color> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    tiles.forEach((t, i) => {
      const [x, z] = tileToWorld(t);
      m.compose(new THREE.Vector3(x, tileHeight(t), z), q, s);
      mesh.setMatrixAt(i, m);
      if (tints) mesh.setColorAt(i, tints.get(tileKey(t)) ?? WHITE);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [tiles, tints]);
  // InstancedMesh capacity is fixed, so recreate when the count changes or colours switch on or off.
  return <instancedMesh key={`${tiles.length}${tints ? "c" : "n"}`} ref={ref} castShadow receiveShadow args={[part.geometry, part.material as THREE.Material, tiles.length]} />;
}

function partsFor(kit: Kit, index: number, fallback: KitPart): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [fallback];
  const parts = kit.parts(index);
  return parts.length > 0 ? parts : [fallback];
}

/** One InstancedMesh per kit part per model index. */
export function ModelGroup({ kit, model, tiles, fallback = FALLBACK, tints }: { kit: Kit; model: number; tiles: Tile[]; fallback?: KitPart; tints?: Map<string, THREE.Color> }) {
  if (tiles.length === 0) return null;
  return (
    <>
      {partsFor(kit, model, fallback).map((p, i) => (
        <ModelInstances key={i} part={p} tiles={tiles} tints={tints} />
      ))}
    </>
  );
}

/** Houses, landmarks and the Castle. Reads only the VillageViewModel. */
export function Houses({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const groups = useMemo(() => buildHouseGroups(view), [view.citizens]);
  const dawn = useDawnSelector(quantiseDawn);
  const tints = useMemo(() => houseNightTints(view, dawn), [view.ambience, view.districts, view.citizens, dawn]);
  const tintsOrUndefined = tints.size > 0 ? tints : undefined;
  const castle = castlePlacement();
  const castleTiles = useMemo(() => [castle.tile], [castle.tile]);
  const castleTints = useMemo(() => {
    const t = castleNightTints(view, castle.tile, dawn);
    return t.size > 0 ? t : undefined;
  }, [view.ambience, view.castle, castle.tile, dawn]);
  return (
    <group>
      <ModelGroup kit={kit} model={castle.model} tiles={castleTiles} fallback={CASTLE_FALLBACK} tints={castleTints} />
      {[...groups].map(([model, items]) => (
        <ModelGroup key={model} kit={kit} model={model} tiles={items.map((p) => p.tile)} tints={tintsOrUndefined} />
      ))}
    </group>
  );
}
