import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { CASTLE_TILE, hexDistance } from "@core/layout";
import { CURSED_TILE_OVERLAP } from "@core/cursed-scene";
import { tileHeight, WATER_RING_WIDTH } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { loadKit, sceneKitStatus, useKit, type Kit, type KitPart, type SceneKitStatus } from "./kit";
import { Citizen } from "./Citizen";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { StatsCard } from "../ui/StatsCard";
import { Houses } from "./Houses";
import { HouseStates } from "./HouseStates";
import { FreedDecor } from "./FreedDecor";
import { CursedMarkers } from "./CursedMarkers";
import { Scenery } from "./Scenery";
import { WorldDetails } from "./WorldDetails";
import { CursedAtmosphere } from "./CursedAtmosphere";
import { Sky } from "./Sky";
import { Bats } from "./Bats";
import { ChroniclerOrb } from "./ChroniclerOrb";
import { CastleCrows } from "./CastleCrows";
import { PostFx } from "./PostFx";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { DistrictGlow } from "./DistrictGlow";
import { HealEffect } from "./HealEffect";
import { REFERENCE_FOV, fitCamera, islandRadiusOf } from "./camera";
import { CameraFocus } from "./CameraFocus";
import { useReducedMotion } from "../state/reducedMotion";
import type { QualityTier } from "../state/quality";
import { loadingPresentation } from "../state/loading";

const GRASS = 0;
const DISTRICT_TINTS = ["#ffffff", "#e6f0c8", "#f2e0c4", "#d8ead8", "#efd6d6", "#d6e0f0"];
const NIGHT_GROUND = "#34483f";
const NIGHT_GROUND_DARK = "#202c29";
const NIGHT_GROUND_FREED = "#465442";
const NIGHT_GROUND_SICK = "#343633";
const CURSED_GRASS_GEOMETRY = (() => {
  const shape = new THREE.Shape();
  for (let index = 0; index < 6; index++) {
    const angle = Math.PI / 6 + index * Math.PI / 3;
    const x = Math.cos(angle) * HEX_SIZE * CURSED_TILE_OVERLAP;
    const y = Math.sin(angle) * HEX_SIZE * CURSED_TILE_OVERLAP;
    if (index === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
})();
const CURSED_GRASS_MATERIAL = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, metalness: 0, depthWrite: true });

interface Item {
  tile: Tile;
  color?: THREE.Color;
}

function Instances({ part, items, scale = 1, flat = false }: { part: KitPart; items: Item[]; scale?: number; flat?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    items.forEach((it, i) => {
      const [x, z] = tileToWorld(it.tile);
      m.compose(new THREE.Vector3(x, flat ? 0.012 : tileHeight(it.tile), z), new THREE.Quaternion(), new THREE.Vector3(scale, scale, scale));
      mesh.setMatrixAt(i, m);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, scale, flat]);
  // Re-create the mesh when the count changes; InstancedMesh capacity is fixed.
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material as THREE.Material, items.length]} receiveShadow />;
}

function GroundGroup({ kit, items, cursed }: { kit: Kit; items: Item[]; cursed: boolean }) {
  const source = kit && kit !== "failed" ? kit.parts(GRASS) : [];
  const parts: KitPart[] = cursed ? [{ geometry: CURSED_GRASS_GEOMETRY, material: CURSED_GRASS_MATERIAL }] : source;
  if (items.length === 0 || parts.length === 0) return null;
  return <>{parts.map((part, index) => <Instances key={index} part={part} items={items} flat={cursed} />)}</>;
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
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    const free = new THREE.Color(view.ambience === "night" ? dawnTint(NIGHT_GROUND, dawn) : "#ffffff");
    for (const c of view.citizens) {
      let color: THREE.Color;
      if (view.ambience === "day") {
        color = new THREE.Color(DISTRICT_TINTS[(districtIndex.get(c.districtId) ?? 0) % DISTRICT_TINTS.length]!);
      } else {
        const district = districts.get(c.districtId);
        const base = district?.redGlow ? NIGHT_GROUND_SICK : district?.dark ? NIGHT_GROUND_DARK : district?.decor !== null ? NIGHT_GROUND_FREED : NIGHT_GROUND;
        color = new THREE.Color(dawnTint(base, dawn));
      }
      byKey.set(key(c.tile), { tile: c.tile, color });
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
  const fit = fitCamera(radius + WATER_RING_WIDTH - 0.5, (camera as THREE.PerspectiveCamera).fov ?? REFERENCE_FOV, aspect);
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
      <GroundGroup kit={kit} items={ground} cursed={view.ambience === "night"} />
      <WorldDetails view={view} />
      <CursedAtmosphere view={view} />
      <Houses view={view} />
      <HouseStates view={view} />
      <FreedDecor view={view} />
      <CursedMarkers view={view} />
      <Scenery view={view} />
      <Bats view={view} reducedMotion={reducedMotion} />
      <ChroniclerOrb view={view} reducedMotion={reducedMotion} />
      <CastleCrows view={view} />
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
  const [kitStatus, setKitStatus] = useState<SceneKitStatus>("loading");
  useEffect(() => {
    let live = true;
    void loadKit().then((kit) => { if (live) setKitStatus(sceneKitStatus(kit)); });
    return () => { live = false; };
  }, []);
  const loading = loadingPresentation(kitStatus, reducedMotion);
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
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        style={{ position: "fixed", inset: 0, background: "#061012", opacity: loading.sceneOpacity, transition: `opacity ${loading.transitionMs}ms ease` }}>
        {view && kitStatus === "ready" && <Island view={view} controls={controls} quality={quality} reducedMotion={reducedMotion} />}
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
      {loading.visible && (
        <div role={kitStatus === "error" ? "alert" : "status"} aria-live="polite" style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", background: "#05090a", color: "#d7e3df", fontFamily: "Georgia, serif", fontSize: 22, letterSpacing: "0.04em" }}>
          {loading.message}
        </div>
      )}
    </>
  );
}
