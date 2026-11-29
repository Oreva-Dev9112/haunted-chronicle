import { useMemo } from "react";
import * as THREE from "three";
import { KIT } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";

/** Gravestone offset from its house tile centre (beside the door, in the yard) and scale. */
export const GRAVESTONE_OFFSET: readonly [number, number] = [-0.55, 0.5];
export const GRAVESTONE_SCALE = 0.45;
export const TOMBSTONE_SCALE = 0.6;
/** Castle eyes: height above ground, sideways spacing, and distance in front of the centre. */
export const CASTLE_EYE = { y: 2.5, dx: 0.45, z: 1.0, radius: 0.16 } as const;

/** Pure: tiles of Citizens whose yard holds a Gravestone (secret finding). Empty in the cozy view. */
export function gravestoneTiles(view: Pick<VillageViewModel, "citizens">): Tile[] {
  return view.citizens.filter((c) => c.gravestone).map((c) => c.tile);
}

/** Pure: tiles of Tombstones (deleted files). Empty in the cozy view. */
export function tombstoneTiles(view: Pick<VillageViewModel, "tombstones">): Tile[] {
  return view.tombstones.map((t) => t.tile);
}

const GRAVE_FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(0.4, 0.6, 0.12).translate(0, 0.3, 0),
  material: new THREE.MeshStandardMaterial({ color: "#8a8a92" }),
};

function partsFor(kit: Kit, model: number): KitPart[] {
  if (kit === null) return [];
  const parts = kit !== "failed" ? kit.parts(model) : [];
  return parts.length > 0 ? parts : [GRAVE_FALLBACK];
}

function Markers({ kit, model, tiles, offset, scale }: { kit: Kit; model: number; tiles: Tile[]; offset: readonly [number, number]; scale: number }) {
  const parts = useMemo(() => partsFor(kit, model), [kit, model]);
  return (
    <>
      {tiles.map((t, n) => {
        const [x, z] = tileToWorld(t);
        return (
          <group key={`${t.q},${t.r},${n}`} position={[x + offset[0], 0, z + offset[1]]} scale={scale}>
            {parts.map((p, i) => (
              <mesh key={i} geometry={p.geometry} material={p.material} castShadow receiveShadow />
            ))}
          </group>
        );
      })}
    </>
  );
}

/** Glowing white eyes on the dark Castle. Static: no blinking or flashing. */
function CastleEyes() {
  const [x, z] = tileToWorld(CASTLE_TILE);
  return (
    <group name="castle-eyes" position={[x, CASTLE_EYE.y, z + CASTLE_EYE.z]}>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * CASTLE_EYE.dx, 0, 0]}>
          <sphereGeometry args={[CASTLE_EYE.radius, 12, 10]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      ))}
      <pointLight color="#ffffff" intensity={2} distance={3} decay={2} position={[0, 0, 0.3]} />
    </group>
  );
}

/** Gravestones (secret findings), Tombstones (deleted files) and the dark Castle's eyes. Reads only the VillageViewModel. */
export function CursedMarkers({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const graves = useMemo(() => gravestoneTiles(view), [view.citizens]);
  const tombs = useMemo(() => tombstoneTiles(view), [view.tombstones]);
  return (
    <group name="cursed-markers">
      <Markers kit={kit} model={KIT.GRAVESTONE} tiles={graves} offset={GRAVESTONE_OFFSET} scale={GRAVESTONE_SCALE} />
      <Markers kit={kit} model={KIT.GRAVE} tiles={tombs} offset={[0, 0]} scale={TOMBSTONE_SCALE} />
      {view.castle.whiteEyes && <CastleEyes />}
    </group>
  );
}
