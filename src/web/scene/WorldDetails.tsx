import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { deriveVillageDetails, type BorderDetail, type DetailModel } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { GROUND_Y, SQUARE_Y } from "./sceneMath";
import { NIGHT_DARK } from "./tint";

/** Kit fence pieces are 0.5 high; this keeps them low beside 0.9 to 1.3 high houses. */
export const FENCE_HEIGHT_SCALE = 0.8;
/** Night tint of the fence runs in the cursed view (the scenery night tint). */
const NIGHT_FENCE = new THREE.Color(NIGHT_DARK);

const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(0.5, 0.6, 0.25).translate(0, 0.3, 0),
  material: new THREE.MeshStandardMaterial({ color: "#6f7651", roughness: 0.95 }),
};

export interface DetailTransform {
  x: number;
  y: number;
  z: number;
  rotation: number;
  scale: number;
  /** Vertical scale when it differs from `scale`. */
  scaleY?: number;
}

const DIRS: readonly Tile[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

/**
 * Kit fence model 34 spans one hex edge at local x = -1 when placed at a tile centre at scale 1.
 * Rotating local -x onto the direction of the border edge puts the piece exactly on that edge,
 * so neighbouring pieces of a run meet at the hex corners.
 */
export function borderTransform(border: BorderDetail): DetailTransform {
  const d = DIRS[border.edge]!;
  const [ax, az] = tileToWorld(border.tile);
  const [bx, bz] = tileToWorld({ q: border.tile.q + d.q, r: border.tile.r + d.r });
  const length = Math.hypot(bx - ax, bz - az) || 1;
  const ux = (bx - ax) / length;
  const uz = (bz - az) / length;
  return { x: ax, y: GROUND_Y, z: az, rotation: Math.atan2(uz, -ux), scale: border.scale, scaleY: border.scale * FENCE_HEIGHT_SCALE };
}

/** Pure conversion for the well and arch gate. */
export function modelTransform(model: DetailModel): DetailTransform {
  const [x, z] = tileToWorld(model.tile);
  const rotation = model.kind === "archGate" ? Math.atan2(x, z) + Math.PI : (model.rotation * Math.PI) / 3;
  return { x, y: model.kind === "well" ? SQUARE_Y : GROUND_Y, z, rotation, scale: model.scale };
}

function DetailModelInstances({ part, transforms, tint }: { part: KitPart; transforms: readonly DetailTransform[]; tint?: THREE.Color }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    transforms.forEach((transform, index) => {
      quaternion.setFromAxisAngle(up, transform.rotation);
      matrix.compose(
        new THREE.Vector3(transform.x, transform.y, transform.z),
        quaternion,
        new THREE.Vector3(transform.scale, transform.scaleY ?? transform.scale, transform.scale),
      );
      mesh.setMatrixAt(index, matrix);
      if (tint) mesh.setColorAt(index, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [transforms, tint]);
  return <instancedMesh key={tint ? "c" : "n"} ref={ref} castShadow receiveShadow args={[part.geometry, part.material as THREE.Material, transforms.length]} />;
}

function partsFor(kit: Kit, model: number): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [FALLBACK];
  const parts = kit.parts(model);
  return parts.length > 0 ? parts : [FALLBACK];
}

/** Fence runs along district edges, the well and the arch gate. All repeated geometry is instanced. */
export function WorldDetails({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const details = useMemo(() => {
    const tileByPath = new Map(view.citizens.map((citizen) => [citizen.path, citizen.tile]));
    return deriveVillageDetails(
      view.districts.map((district) => ({
        id: district.id,
        seedAnchor: district.seedAnchor,
        citizenTiles: district.citizenPaths.flatMap((path) => (tileByPath.has(path) ? [tileByPath.get(path)!] : [])),
      })),
    );
  }, [view.citizens, view.districts]);

  const grouped = useMemo(() => {
    const map = new Map<number, DetailTransform[]>();
    for (const border of details.borders) {
      const list = map.get(border.model) ?? [];
      list.push(borderTransform(border));
      map.set(border.model, list);
    }
    for (const model of details.models) {
      const list = map.get(model.model) ?? [];
      list.push(modelTransform(model));
      map.set(model.model, list);
    }
    return map;
  }, [details]);

  const fences = useMemo(() => {
    const map = new Map<number, DetailTransform[]>();
    for (const border of details.borders) {
      if (border.kind !== "fence") continue;
      const list = map.get(border.model) ?? [];
      list.push(borderTransform(border));
      map.set(border.model, list);
    }
    return map;
  }, [details]);

  // The well and the arch gate dress the cozy view only. In the cursed view only the fence runs
  // stay, darkened, because the crows perch on them. Paths and the Castle square are drawn for both
  // views by VillagePaths and CastleSquare.
  if (view.ambience === "night") {
    return (
      <group name="world-details-night">
        {[...fences].map(([model, transforms]) =>
          partsFor(kit, model).map((part, index) => <DetailModelInstances key={`${model}:${index}`} part={part} transforms={transforms} tint={NIGHT_FENCE} />),
        )}
      </group>
    );
  }

  return (
    <group name="world-details">
      {[...grouped].map(([model, transforms]) =>
        partsFor(kit, model).map((part, index) => <DetailModelInstances key={`${model}:${index}`} part={part} transforms={transforms} />),
      )}
    </group>
  );
}
