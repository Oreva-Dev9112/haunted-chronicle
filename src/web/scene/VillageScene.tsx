import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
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
import { Houses } from "./Houses";
import { HouseStates } from "./HouseStates";
import { FreedDecor } from "./FreedDecor";
import { CursedMarkers } from "./CursedMarkers";
import { Scenery } from "./Scenery";
import { Sky } from "./Sky";
import { Bats } from "./Bats";
import { ChroniclerOrb } from "./ChroniclerOrb";
import { PostFx } from "./PostFx";
import { districtNightTints, NIGHT_DARK } from "./tint";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { DistrictGlow } from "./DistrictGlow";
import { HealEffect } from "./HealEffect";
import { REFERENCE_FOV, fitCamera, islandRadiusOf } from "./camera";
import { CameraFocus } from "./CameraFocus";
import { useReducedMotion } from "../state/reducedMotion";
import type { QualityTier } from "../state/quality";

const GRASS = 0;
const DISTRICT_TINTS = ["#ffffff", "#e6f0c8", "#f2e0c4", "#d8ead8", "#efd6d6", "#d6e0f0"];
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
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material as THREE.Material, items.length]} receiveShadow />;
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
  quality,
  reducedMotion,
}: {
  view: VillageViewModel;
  controls: React.RefObject<OrbitControlsImpl | null>;
  quality: QualityTier;
  reducedMotion: boolean;
}) {
  const kit = useKit();
  const camera = useThree((st) => st.camera);
  const aspect = useThree((st) => st.size.width / Math.max(st.size.height, 1));
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const dawn = useDawnSelector(quantiseDawn);
  const radius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);

  // Grass under the whole island, tinted per district. Houses, scenery and water are separate components.
  const ground = useMemo(() => {
    const districtIndex = new Map(view.districts.map((d, i) => [d.id, i]));
    const key = (t: Tile) => `${t.q},${t.r}`;
    const byKey = new Map<string, Item>();
    // Night: ground follows the prototype's variants. Freed districts lit, sick red, the rest dark.
    const night = districtNightTints(view, dawn);
    const free = new THREE.Color(night.size > 0 ? dawnTint(NIGHT_DARK, dawn) : "#ffffff");
    for (const c of view.citizens) {
      const tint = DISTRICT_TINTS[(districtIndex.get(c.districtId) ?? 0) % DISTRICT_TINTS.length]!;
      byKey.set(key(c.tile), { tile: c.tile, color: night.size > 0 ? (night.get(c.districtId) ?? free) : new THREE.Color(tint) });
    }
    const tiles: Item[] = [];
    for (let q = -radius; q <= radius; q++) {
      for (let r = -radius; r <= radius; r++) {
        const t = { q, r };
        if (hexDistance(CASTLE_TILE, t) > radius) continue;
        tiles.push(byKey.get(key(t)) ?? { tile: t, color: free });
      }
    }
    return tiles;
  }, [view.citizens, view.districts, view.ambience, radius, dawn]);

  // God view: fit the whole island on load and whenever the island size changes.
  const fitted = useRef(0);
  const fit = fitCamera(radius, (camera as THREE.PerspectiveCamera).fov ?? REFERENCE_FOV, aspect);
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c || fitted.current === radius) return;
    fitted.current = radius;
    c.target.set(0, 0, 0);
    camera.position.set(...fit.position);
    camera.lookAt(0, 0, 0);
    c.update();
  }, [radius, camera, controls, fit.position]);

  return (
    <group>
      <Group kit={kit} index={GRASS} items={ground} fallback={PLACEHOLDER_TILE} />
      <Houses view={view} />
      <HouseStates view={view} />
      <FreedDecor view={view} />
      <CursedMarkers view={view} />
      <Scenery view={view} />
      <Bats view={view} reducedMotion={reducedMotion} />
      <ChroniclerOrb view={view} reducedMotion={reducedMotion} />
      <DistrictGlow view={view} />
      <HealEffect view={view} reducedMotion={reducedMotion} />
      <Sky ambience={view.ambience} clouds={view.clouds} islandRadius={radius} cameraDistance={fit.distance} />
      {view.citizens.map((c) => (
        <Citizen
          key={c.path}
          citizen={c}
          active={c.path === hovered || c.path === selected}
          onHover={setHovered}
          onSelect={(p) => setSelected((cur) => (cur === p ? null : p))}
        />
      ))}
      <PostFx tier={quality} ambience={view.ambience} fitDistance={fit.distance} controls={controls} />
      <OrbitControls ref={controls} target={[0, 0, 0]} minDistance={4} maxDistance={fit.distance * 2} maxPolarAngle={Math.PI / 2.1} />
      <CameraFocus controls={controls} reducedMotion={reducedMotion} />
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

export function VillageScene({ view, quality = "high" }: { view: VillageViewModel | null; quality?: QualityTier }) {
  const reducedMotion = useReducedMotion();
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
      <Canvas
        shadows
        camera={{ position: [0, 30, 27], fov: REFERENCE_FOV, near: 0.5, far: 1200 }}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }} style={{ position: "fixed", inset: 0, background: "#bfe3f5" }}>
        {view && <Island view={view} controls={controls} quality={quality} reducedMotion={reducedMotion} />}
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
