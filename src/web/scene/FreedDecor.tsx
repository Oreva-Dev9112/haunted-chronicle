import * as THREE from "three";
import type { Decor, DistrictView, VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";

/** Kit model indices for the decor kinds. */
export const DECOR_MODELS: Record<Decor, number> = { lantern: 42, jackOLantern: 43, candles: 44 };


const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(0.25, 0.4, 0.25).translate(0, 0.2, 0),
  material: new THREE.MeshStandardMaterial({ color: "#e8a540", emissive: "#ffb85c", emissiveIntensity: 0.6 }),
};

function partsFor(kit: Kit, decor: Decor): KitPart[] {
  if (kit === null) return [];
  const parts = kit !== "failed" ? kit.parts(DECOR_MODELS[decor]) : [];
  return parts.length > 0 ? parts : [FALLBACK];
}

function DecorItem({ district, kit }: { district: DistrictView; kit: Kit }) {
  const decor = district.decor;
  if (decor === null) return null;
  const [x, z] = tileToWorld(district.seedAnchor);
  return (
    <group position={[x + 0.7, 0, z + 0.7]}>
      {partsFor(kit, decor).map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} />
      ))}
    </group>
  );
}

/** Lanterns, jack-o'-lanterns, and candles in Freed Districts (the glow is DistrictGlow) (req 12.3, 12.4). */
export function FreedDecor({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  return (
    <group>
      {view.districts
        .filter((d) => d.decor !== null)
        .map((d) => (
          <DecorItem key={d.id} district={d} kit={kit} />
        ))}
    </group>
  );
}
