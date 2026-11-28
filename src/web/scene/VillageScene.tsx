import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { CASTLE_TILE, hexDistance } from "@core/layout";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { Citizen } from "./Citizen";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { StatsCard } from "../ui/StatsCard";

const GRASS = 0;
const CASTLE = 22;
const DISTRICT_TINTS = ["#ffffff", "#e6f0c8", "#f2e0c4", "#d8ead8", "#efd6d6", "#d6e0f0"];
const PLACEHOLDER: KitPart = {
  geometry: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  material: new THREE.MeshStandardMaterial({ color: "#c9a27a" }),
};
const PLACEHOLDER_TILE: KitPart = {
  geometry: new THREE.CylinderGeometry(HEX_SIZE, HEX_SIZE, 1, 6).rotateY(Math.PI / 6).translate(0, -0.5, 0),
  material: new THREE.MeshStandardMaterial({ color: "#8fbf5a" }),
};


interface Item {
  tile: Tile;
  color?: THREE.Color;
}

function Instances({ part, items, scale = 1 }: { part: KitPart; items: Item[]; scale?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    items.forEach((it, i) => {
      const [x, z] = tileToWorld(it.tile);
      m.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(scale, scale, scale));
      mesh.setMatrixAt(i, m);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, scale]);
  // Re-create the mesh when the count changes; InstancedMesh capacity is fixed.
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material as THREE.Material, items.length]} />;
}

function Group({ kit, index, items, fallback }: { kit: Kit; index: number; items: Item[]; fallback: KitPart }) {
  if (items.length === 0) return null;
  const parts = kit && kit !== "failed" ? kit.parts(index) : [];
  const use = parts.length > 0 ? parts : kit === null ? [] : [fallback];
  return (
    <>
      {use.map((p, i) => (
        <Instances key={i} part={p} items={items} />
      ))}
    </>
  );
}

function Island({
  view,
  controls,
}: {
  view: VillageViewModel;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const kit = useKit();
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const { ground, houses, radius } = useMemo(() => {
    const districtIndex = new Map(view.districts.map((d, i) => [d.id, i]));
    const byKey = new Map<string, Item>();
    const key = (t: Tile) => `${t.q},${t.r}`;
    let maxDist = 2;
    const houseByModel = new Map<number, Item[]>();
    for (const c of view.citizens) {
      maxDist = Math.max(maxDist, hexDistance(CASTLE_TILE, c.tile));
      const tint = DISTRICT_TINTS[(districtIndex.get(c.districtId) ?? 0) % DISTRICT_TINTS.length]!;
      byKey.set(key(c.tile), { tile: c.tile, color: new THREE.Color(tint) });
      const list = houseByModel.get(c.houseModel) ?? [];
      list.push({ tile: c.tile });
      houseByModel.set(c.houseModel, list);
    }
    // Island base: every tile within the ring around the farthest citizen; unused tiles stay plain.
    const R = maxDist + 1;
    const tiles: Item[] = [];
    for (let q = -R; q <= R; q++) {
      for (let r = -R; r <= R; r++) {
        const t = { q, r };
        if (hexDistance(CASTLE_TILE, t) > R) continue;
        tiles.push(byKey.get(key(t)) ?? { tile: t, color: new THREE.Color("#ffffff") });
      }
    }
    return { ground: tiles, houses: houseByModel, radius: R };
  }, [view]);

  return (
    <group>
      <Group kit={kit} index={GRASS} items={ground} fallback={PLACEHOLDER_TILE} />
      <Group kit={kit} index={CASTLE} items={[{ tile: CASTLE_TILE }]} fallback={{ ...PLACEHOLDER, geometry: new THREE.BoxGeometry(2, 2, 2).translate(0, 1, 0) }} />
      {[...houses].map(([model, items]) => (
        <Group key={model} kit={kit} index={model} items={items} fallback={PLACEHOLDER} />
      ))}
      {view.citizens.map((c) => (
        <Citizen
          key={c.path}
          citizen={c}
          active={c.path === hovered || c.path === selected}
          onHover={setHovered}
          onSelect={(p) => setSelected((cur) => (cur === p ? null : p))}
        />
      ))}
      <OrbitControls ref={controls} target={[0, 0, 0]} maxDistance={radius * 6 + 10} maxPolarAngle={Math.PI / 2.1} />
    </group>
  );
}

const ZOOM_STEP = 0.8;
const buttonStyle: React.CSSProperties = {
  width: 36,
  height: 36,
  fontSize: 20,
  borderRadius: 8,
  border: "1px solid #2a1a12",
  background: "rgba(255,255,255,0.9)",
  cursor: "pointer",
};

export function VillageScene({ view }: { view: VillageViewModel | null }) {
  const controls = useRef<OrbitControlsImpl | null>(null);
  const zoom = (factor: number) => {
    const c = controls.current;
    if (!c) return;
    const offset = c.object.position.clone().sub(c.target).multiplyScalar(factor);
    const len = offset.length();
    if (len < c.minDistance || len > c.maxDistance) return;
    c.object.position.copy(c.target).add(offset);
    c.update();
  };
  return (
    <>
      <Canvas camera={{ position: [10, 12, 14], fov: 45 }} style={{ position: "fixed", inset: 0, background: "#bfe3f5" }}>
        <ambientLight intensity={1.2} />
        <directionalLight position={[8, 14, 6]} intensity={2} />
        {view && <Island view={view} controls={controls} />}
      </Canvas>
      {view && <StatsCard view={view} />}
      <div style={{ position: "fixed", right: 12, bottom: 12, display: "flex", flexDirection: "column", gap: 6 }}>
        <button type="button" aria-label="Zoom in" style={buttonStyle} onClick={() => zoom(ZOOM_STEP)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" style={buttonStyle} onClick={() => zoom(1 / ZOOM_STEP)}>
          −
        </button>
      </div>
    </>
  );
}
