import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { deriveVillageDetails, fencePose, DETAIL_MODELS, type BorderDetail, type DetailModel } from "@core/scenery";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { GROUND_Y, SQUARE_Y } from "./sceneMath";
import { NIGHT_DARK } from "./tint";
import { applySettle, newSettleWork, useFreedSettle, type SettleOwner, type SettleSpec, type SettleWork } from "./Houses";
import { edgeSeed, type SettlePose } from "./transitions";

/** Kit fence pieces are 0.5 high; this keeps them low beside 0.9 to 1.3 high houses. */
export const FENCE_HEIGHT_SCALE = 0.8;
/** Night tint of the fence runs in the cursed view (the scenery night tint). */
const NIGHT_FENCE = new THREE.Color(NIGHT_DARK);

const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(0.25, 0.6, 0.5).translate(0, 0.3, 0),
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

/**
 * A fence piece lies flat along its hex edge: centred on the edge midpoint, turned about the
 * vertical axis only (yaw from the edge direction), its base on the flat ground. The kit fence
 * geometry is re-centred by `centreFenceParts`, so its length runs along local z from the origin.
 */
export function borderTransform(border: BorderDetail): DetailTransform {
  const pose = fencePose(border);
  return { x: pose.x, y: GROUND_Y, z: pose.z, rotation: pose.yaw, scale: border.scale, scaleY: border.scale * FENCE_HEIGHT_SCALE };
}

/**
 * Kit fence model 34 sits at local x = -1 (x thickness 0.1, z length 1.155 = one hex edge, y 0 to
 * 0.5, upright). Re-centre every part with the parts' shared bounding box so the piece's centre
 * is at the origin, its base at y = 0 and its length along local z (a model whose long side is x
 * is turned a quarter about y first). Yaw-only placement then lays it exactly along the edge.
 */
export function centreFenceParts(parts: readonly KitPart[]): KitPart[] {
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    if (p.geometry.boundingBox) box.union(p.geometry.boundingBox);
  }
  if (box.isEmpty()) return [...parts];
  const centre = box.getCenter(new THREE.Vector3());
  const alongX = box.max.x - box.min.x > box.max.z - box.min.z;
  return parts.map((p) => {
    const geometry = p.geometry.clone().translate(-centre.x, -box.min.y, -centre.z);
    if (alongX) geometry.rotateY(Math.PI / 2);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return { geometry, material: p.material };
  });
}

/** Pure conversion for the well and arch gate. */
export function modelTransform(model: DetailModel): DetailTransform {
  const [x, z] = tileToWorld(model.tile);
  const rotation = model.kind === "archGate" ? Math.atan2(x, z) + Math.PI : (model.rotation * Math.PI) / 3;
  return { x, y: model.kind === "well" ? SQUARE_Y : GROUND_Y, z, rotation, scale: model.scale };
}

function DetailModelInstances({ part, transforms, tint, settle }: { part: KitPart; transforms: readonly DetailTransform[]; tint?: THREE.Color; settle?: SettleSpec }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const work = useMemo(newSettleWork, []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const placeAt = useMemo(
    () => (i: number, pose: SettlePose, w: SettleWork) => {
      const t = transforms[i]!;
      w.p.set(t.x, t.y + pose.dy, t.z);
      w.q.setFromAxisAngle(up, t.rotation);
      w.s.set(t.scale * pose.scale, (t.scaleY ?? t.scale) * pose.scale, t.scale * pose.scale);
      w.m.compose(w.p, w.q, w.s);
    },
    [transforms, up],
  );
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh || !settle) return;
    applySettle(mesh, settle, clock.elapsedTime * 1000, work, placeAt);
  });
  useLayoutEffect(() => {
    work.displaced = false;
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

const centredFences = new WeakMap<object, KitPart[]>();

function partsFor(kit: Kit, model: number): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [FALLBACK];
  const parts = kit.parts(model);
  if (parts.length === 0) return [FALLBACK];
  if (model !== DETAIL_MODELS.fence) return parts;
  const hit = centredFences.get(kit);
  if (hit) return hit;
  const centred = centreFenceParts(parts);
  centredFences.set(kit, centred);
  return centred;
}

type ViewDetails = ReturnType<typeof deriveVillageDetails>;
/** Pure: the fence runs, well and arch gate of a view. */
export function deriveViewDetails(view: Pick<VillageViewModel, "citizens" | "districts">): ViewDetails {
  const tileByPath = new Map(view.citizens.map((citizen) => [citizen.path, citizen.tile]));
  return deriveVillageDetails(
    view.districts.map((district) => ({
      id: district.id,
      seedAnchor: district.seedAnchor,
      citizenTiles: district.citizenPaths.flatMap((path) => (tileByPath.has(path) ? [tileByPath.get(path)!] : [])),
    })),
  );
}
/** Pure: detail transforms grouped by kit model (the cozy view draws every group, the cursed view only the fences). */
export function detailGroups(details: ViewDetails): Map<number, DetailTransform[]> {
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
}
/** Fence runs along district edges, the well and the arch gate. All repeated geometry is instanced. */
export function WorldDetails({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const details = useMemo(() => deriveViewDetails(view), [view.citizens, view.districts]);
  const grouped = useMemo(() => detailGroups(details), [details]);

  const starts = useFreedSettle(view);
  const fences = useMemo(() => {
    const map = new Map<number, { transforms: DetailTransform[]; settle: SettleSpec }>();
    for (const border of details.borders) {
      if (border.kind !== "fence") continue;
      const entry = map.get(border.model) ?? { transforms: [], settle: { starts, owners: [] } };
      entry.transforms.push(borderTransform(border));
      (entry.settle.owners as SettleOwner[]).push({ districtId: border.districtId, seed: edgeSeed(border.tile.q, border.tile.r, border.edge) });
      map.set(border.model, entry);
    }
    return map;
  }, [details, starts]);

  // The well and the arch gate dress the cozy view only. In the cursed view only the fence runs
  // stay, darkened, because the crows perch on them. Paths and the Castle square are drawn for both
  // views by VillagePaths and CastleSquare.
  if (view.ambience === "night") {
    return (
      <group name="world-details-night">
        {[...fences].map(([model, { transforms, settle }]) =>
          partsFor(kit, model).map((part, index) => <DetailModelInstances key={`${model}:${index}`} part={part} transforms={transforms} tint={NIGHT_FENCE} settle={settle} />),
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
