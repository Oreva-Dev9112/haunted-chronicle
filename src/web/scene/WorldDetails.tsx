import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import {
  deriveVillageDetails,
  tileHeight,
  type BorderDetail,
  type DetailModel,
  type DetailSegment,
} from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { HEX_SIZE, tileToWorld } from "./tiles";

const DIRT = new THREE.MeshStandardMaterial({ color: "#6d5135", roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
const COURTYARD = new THREE.MeshStandardMaterial({ color: "#6c5439", roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3 });
const SEGMENT_GEOMETRY = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const COURTYARD_GEOMETRY = new THREE.CircleGeometry(HEX_SIZE * 2.3, 48).rotateX(-Math.PI / 2);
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
}

const directionOf = (from: Tile, to: Tile): { x: number; z: number; length: number; rotation: number } => {
  const [ax, az] = tileToWorld(from);
  const [bx, bz] = tileToWorld(to);
  const dx = bx - ax;
  const dz = bz - az;
  return { x: (ax + bx) / 2, z: (az + bz) / 2, length: Math.hypot(dx, dz), rotation: Math.atan2(dx, dz) };
};

/** Pure conversion from axial detail descriptors to world-space model transforms. */
export function borderTransform(border: BorderDetail): DetailTransform {
  const dirs: readonly Tile[] = [
    { q: 1, r: 0 },
    { q: 1, r: -1 },
    { q: 0, r: -1 },
    { q: -1, r: 0 },
    { q: -1, r: 1 },
    { q: 0, r: 1 },
  ];
  const d = dirs[border.edge]!;
  const neighbour = { q: border.tile.q + d.q, r: border.tile.r + d.r };
  const line = directionOf(border.tile, neighbour);
  return {
    x: line.x,
    y: Math.max(tileHeight(border.tile), tileHeight(neighbour)),
    z: line.z,
    rotation: line.rotation + Math.PI / 2,
    scale: border.scale,
  };
}

/** Pure conversion for the well and arch gate. */
export function modelTransform(model: DetailModel): DetailTransform {
  const [x, z] = tileToWorld(model.tile);
  const rotation = model.kind === "archGate" ? Math.atan2(x, z) + Math.PI : (model.rotation * Math.PI) / 3;
  return { x, y: tileHeight(model.tile), z, rotation, scale: model.scale };
}

function SegmentInstances({ segments }: { segments: readonly DetailSegment[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    segments.forEach((segment, index) => {
      const line = directionOf(segment.from, segment.to);
      quaternion.setFromAxisAngle(up, line.rotation);
      const lift = Math.max(tileHeight(segment.from), tileHeight(segment.to)) + 0.035;
      matrix.compose(new THREE.Vector3(line.x, lift, line.z), quaternion, new THREE.Vector3(segment.width, 1, Math.max(line.length, 0.01)));
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [segments]);
  if (segments.length === 0) return null;
  return <instancedMesh ref={ref} args={[SEGMENT_GEOMETRY, DIRT, segments.length]} receiveShadow renderOrder={1} />;
}

function Courtyard({ tiles }: { tiles: readonly Tile[] }) {
  const centre = tiles.find((tile) => tile.q === 0 && tile.r === 0) ?? { q: 0, r: 0 };
  const [x, z] = tileToWorld(centre);
  return <mesh geometry={COURTYARD_GEOMETRY} material={COURTYARD} position={[x, tileHeight(centre) + 0.04, z]} receiveShadow renderOrder={1} />;
}

function DetailModelInstances({ part, transforms }: { part: KitPart; transforms: readonly DetailTransform[] }) {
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
        new THREE.Vector3(transform.scale, transform.scale, transform.scale),
      );
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [transforms]);
  return <instancedMesh ref={ref} castShadow receiveShadow args={[part.geometry, part.material as THREE.Material, transforms.length]} />;
}

function partsFor(kit: Kit, model: number): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [FALLBACK];
  const parts = kit.parts(model);
  return parts.length > 0 ? parts : [FALLBACK];
}

/** Dirt paths, low district borders and Castle courtyard. All repeated geometry is instanced. */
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

  // Keep the exact pass-1 Cozy composition. The cursed view replaces these warm spokes and
  // orange courtyard with internal dark paths and grey cobblestone in CursedAtmosphere.
  if (view.ambience === "night") return null;

  return (
    <group name="world-details">
      <SegmentInstances segments={details.paths} />
      <Courtyard tiles={details.courtyardTiles} />
      {[...grouped].map(([model, transforms]) =>
        partsFor(kit, model).map((part, index) => <DetailModelInstances key={`${model}:${index}`} part={part} transforms={transforms} />),
      )}
    </group>
  );
}
