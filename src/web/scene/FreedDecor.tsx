import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Tile } from "@core/types";
import type { Decor, DistrictView, VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { DECOR_SCALE, decorSpots } from "./sceneMath";
import { useFreedSettle, type SettleStarts } from "./Houses";
import { newSettlePose, settleDelay, settleOffset } from "./transitions";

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

function DecorItem({ district, tiles, kit, starts }: { district: DistrictView; tiles: Tile[]; kit: Kit; starts: SettleStarts }) {
  const decor = district.decor;
  const spots = useMemo(() => decorSpots(tiles), [tiles]);
  const groups = useRef<(THREE.Group | null)[]>([]);
  const pose = useMemo(newSettlePose, []);
  const displaced = useRef(false);
  const scale = decor === null ? 1 : DECOR_SCALE[decor];
  // Lanterns pop in with the same settle as the district's houses; nothing runs otherwise.
  useFrame(({ clock }) => {
    const start = starts.get(district.id);
    if (start === undefined && !displaced.current) return;
    let moved = false;
    groups.current.forEach((g, n) => {
      if (!g) return;
      if (start === undefined) {
        pose.dy = 0;
        pose.scale = 1;
      } else settleOffset(clock.elapsedTime * 1000 - start, settleDelay(n * 7919 + 1), pose);
      if (pose.dy !== 0 || pose.scale !== 1) moved = true;
      g.position.y = pose.dy;
      g.scale.setScalar(scale * pose.scale);
    });
    displaced.current = moved;
  });
  if (decor === null) return null;
  return (
    <>
      {spots.map((spot, n) => {
        const [x, z] = tileToWorld(spot.tile);
        return (
          <group key={n} ref={(g) => { groups.current[n] = g; }} position={[x + spot.dx, 0, z + spot.dz]} scale={scale}>
            {partsFor(kit, decor).map((p, i) => (
              <mesh key={i} geometry={p.geometry} material={p.material} castShadow />
            ))}
          </group>
        );
      })}
    </>
  );
}

/** Lanterns, jack-o'-lanterns, and candles in Freed Districts (the glow is DistrictGlow) (req 12.3, 12.4). */
export function FreedDecor({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const starts = useFreedSettle(view);
  // House tiles per district, in the district's own path order.
  const tilesByDistrict = useMemo(() => {
    const byPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
    return new Map(view.districts.map((d) => [d.id, d.citizenPaths.flatMap((p) => (byPath.has(p) ? [byPath.get(p)!] : []))]));
  }, [view.citizens, view.districts]);
  return (
    <group>
      {view.districts
        .filter((d) => d.decor !== null)
        .map((d) => (
          <DecorItem key={d.id} district={d} tiles={tilesByDistrict.get(d.id) ?? [d.seedAnchor]} kit={kit} starts={starts} />
        ))}
    </group>
  );
}
