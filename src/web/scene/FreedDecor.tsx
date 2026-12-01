import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Decor, VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { DECOR_SCALE, decorSpots } from "./sceneMath";
import { applySettle, newSettleWork, useFreedSettle, type SettleOwner, type SettleSpec, type SettleStarts, type SettleWork } from "./Houses";
import type { SettlePose } from "./transitions";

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

/** One decor piece: its world spot, the owner for the settle (district and the spot's own stagger seed) and its kind. */
export interface DecorPlacement {
  decor: Decor;
  x: number;
  z: number;
  scale: number;
  owner: SettleOwner;
}

/**
 * Pure: every decor piece of every Freed District, grouped by decor kind (lantern, jack-o'-lantern, candles).
 * Each kind is drawn as one InstancedMesh per kit part, however many districts are freed.
 */
export function buildDecorGroups(view: Pick<VillageViewModel, "districts" | "citizens">): Map<Decor, DecorPlacement[]> {
  const byPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
  const groups = new Map<Decor, DecorPlacement[]>();
  for (const d of view.districts) {
    if (d.decor === null) continue;
    const tiles = d.citizenPaths.flatMap((p) => (byPath.has(p) ? [byPath.get(p)!] : []));
    const spots = decorSpots(tiles);
    const list = groups.get(d.decor) ?? [];
    spots.forEach((spot, n) => {
      const [x, z] = tileToWorld(spot.tile);
      list.push({ decor: d.decor!, x: x + spot.dx, z: z + spot.dz, scale: DECOR_SCALE[d.decor!], owner: { districtId: d.id, seed: n * 7919 + 1 } });
    });
    groups.set(d.decor, list);
  }
  return groups;
}

function DecorInstances({ part, items, starts }: { part: KitPart; items: DecorPlacement[]; starts: SettleStarts }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const work = useMemo(newSettleWork, []);
  const spec = useMemo<SettleSpec>(() => ({ starts, owners: items.map((it) => it.owner) }), [starts, items]);
  // Lanterns pop in with the same settle as the district's houses; nothing runs otherwise.
  const place = useMemo(
    () => (i: number, pose: SettlePose, w: SettleWork) => {
      const it = items[i]!;
      w.p.set(it.x, pose.dy, it.z);
      w.q.identity();
      w.s.setScalar(it.scale * pose.scale);
      w.m.compose(w.p, w.q, w.s);
    },
    [items],
  );
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (mesh) applySettle(mesh, spec, clock.elapsedTime * 1000, work, place);
  });
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    work.displaced = false;
    work.pose.dy = 0;
    work.pose.scale = 1;
    for (let i = 0; i < items.length; i++) {
      place(i, work.pose, work);
      mesh.setMatrixAt(i, work.m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, place, work]);
  return <instancedMesh key={items.length} ref={ref} castShadow args={[part.geometry, part.material as THREE.Material, items.length]} />;
}
/** Lanterns, jack-o'-lanterns, and candles in Freed Districts (the glow is DistrictGlow) (req 12.3, 12.4). */
export function FreedDecor({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const starts = useFreedSettle(view);
  const groups = useMemo(() => buildDecorGroups(view), [view.citizens, view.districts]);
  return (
    <group name="freed-decor">
      {[...groups].map(([decor, items]) => partsFor(kit, decor).map((part, i) => <DecorInstances key={`${decor}:${i}`} part={part} items={items} starts={starts} />))}
    </group>
  );
}
