import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { CASTLE_TILE, hexDistance } from "@core/layout";
import { CURSED_TILE_OVERLAP } from "@core/cursed-scene";
import { WATER_RING_WIDTH } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { loadKit, sceneKitStatus, type KitPart, type SceneKitStatus } from "./kit";
import { Villagers } from "./Citizen";
import { HEX_SIZE, tileToWorld } from "./tiles";
import { StatsCard } from "../ui/StatsCard";
import { Houses } from "./Houses";
import { HouseStates } from "./HouseStates";
import { FreedDecor } from "./FreedDecor";
import { CursedMarkers } from "./CursedMarkers";
import { Scenery } from "./Scenery";
import { WorldDetails } from "./WorldDetails";
import { CastleSquare, VillagePaths } from "./VillagePaths";
import { COZY_GRASS, GROUND_Y, cozyGrassColor, hslToHex } from "./sceneMath";
import { CursedAtmosphere } from "./CursedAtmosphere";
import { Sky } from "./Sky";
import { Bats } from "./Bats";
import { ChroniclerOrb } from "./ChroniclerOrb";
import { CastleCrows } from "./CastleCrows";
import { AmbientLife } from "./AmbientLife";
import { particleBudget } from "./lifeMath";
import { PostFx } from "./PostFx";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { DistrictGlow } from "./DistrictGlow";
import { HealEffect } from "./HealEffect";
import { REFERENCE_FOV, fitCamera, islandRadiusOf } from "./camera";
import { CameraFocus } from "./CameraFocus";
import { DirectorRig } from "./camera/DirectorMode";
import { useReducedMotion } from "../state/reducedMotion";
import type { QualityTier } from "../state/quality";
import { loadingPresentation } from "../state/loading";
import { stormActive } from "../state/storm";
import { UI_BUTTON_CLASS } from "../ui/theme";

const NIGHT_GROUND = "#34483f";
const NIGHT_GROUND_DARK = "#202c29";
const NIGHT_GROUND_FREED = "#465442";
const NIGHT_GROUND_SICK = "#343633";
function flatHex(size: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let index = 0; index < 6; index++) {
    const angle = Math.PI / 6 + index * Math.PI / 3;
    const x = Math.cos(angle) * size;
    const y = Math.sin(angle) * size;
    if (index === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}
const CURSED_GRASS_GEOMETRY = flatHex(HEX_SIZE * CURSED_TILE_OVERLAP);
const CURSED_GRASS_MATERIAL = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, metalness: 0, depthWrite: true });

/**
 * Cozy grass. The kit grass texture is mustard (#c0c537, hue about 62) and its bevelled tiles show
 * seams, so cozy ground is flat, untextured and coloured per tile with cozyGrassColor. Tiles are
 * exact hexes (no overlap, so no z-fighting between neighbours) over a slightly larger base layer
 * in the mean grass colour, which hides any hairline crack between instances.
 */
const COZY_GRASS_GEOMETRY = flatHex(HEX_SIZE);
const COZY_GRASS_MATERIAL = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, metalness: 0 });
const COZY_BASE_MATERIAL = new THREE.MeshStandardMaterial({
  color: hslToHex(COZY_GRASS.hue, COZY_GRASS.saturation, COZY_GRASS.lightness),
  roughness: 1,
  metalness: 0,
});
const COZY_BASE_Y = GROUND_Y - 0.006;

interface Item {
  tile: Tile;
  color?: THREE.Color;
}

function Instances({ part, items, y = GROUND_Y, colored = true }: { part: KitPart; items: Item[]; y?: number; colored?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    items.forEach((it, i) => {
      const [x, z] = tileToWorld(it.tile);
      m.compose(p.set(x, y, z), q, s);
      mesh.setMatrixAt(i, m);
      if (colored && it.color) mesh.setColorAt(i, it.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, y, colored]);
  // Re-create the mesh when the count changes; InstancedMesh capacity is fixed.
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material as THREE.Material, items.length]} receiveShadow />;
}

function GroundGroup({ items, cursed }: { items: Item[]; cursed: boolean }) {
  if (items.length === 0) return null;
  if (cursed) return <Instances part={{ geometry: CURSED_GRASS_GEOMETRY, material: CURSED_GRASS_MATERIAL }} items={items} />;
  return (
    <>
      <Instances part={{ geometry: CURSED_GRASS_GEOMETRY, material: COZY_BASE_MATERIAL }} items={items} y={COZY_BASE_Y} colored={false} />
      <Instances part={{ geometry: COZY_GRASS_GEOMETRY, material: COZY_GRASS_MATERIAL }} items={items} />
    </>
  );
}

function Island({
  view,
  controls,
  quality,
  reducedMotion,
  directing,
  onDirectorDone,
}: {
  view: VillageViewModel;
  controls: React.RefObject<OrbitControlsImpl | null>;
  quality: QualityTier;
  reducedMotion: boolean;
  directing: boolean;
  onDirectorDone: () => void;
}) {
  const camera = useThree((st) => st.camera);
  const aspect = useThree((st) => st.size.width / Math.max(st.size.height, 1));
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const dawn = useDawnSelector(quantiseDawn);
  const budget = useMemo(() => particleBudget(quality, reducedMotion), [quality, reducedMotion]);
  const radius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);

  // Grass under the whole island, tinted per district. Houses, scenery and water are separate components.
  const ground = useMemo(() => {
    const districtIndex = new Map(view.districts.map((d, i) => [d.id, i]));
    const key = (t: Tile) => `${t.q},${t.r}`;
    const byKey = new Map<string, Item>();
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    const day = view.ambience === "day";
    const free = new THREE.Color(dawnTint(NIGHT_GROUND, dawn));
    for (const c of view.citizens) {
      let color: THREE.Color;
      if (day) {
        color = new THREE.Color(cozyGrassColor(c.tile, districtIndex.get(c.districtId) ?? 0));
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
        tiles.push(byKey.get(key(t)) ?? { tile: t, color: day ? new THREE.Color(cozyGrassColor(t)) : free });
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
      <GroundGroup items={ground} cursed={view.ambience === "night"} />
      <CastleSquare ambience={view.ambience} />
      <VillagePaths view={view} />
      <WorldDetails view={view} />
      <CursedAtmosphere view={view} />
      <Houses view={view} />
      <HouseStates view={view} />
      <FreedDecor view={view} />
      <CursedMarkers view={view} />
      <Scenery view={view} />
      <Bats view={view} reducedMotion={reducedMotion} quality={quality} />
      <ChroniclerOrb view={view} reducedMotion={reducedMotion} />
      <CastleCrows view={view} />
      <AmbientLife view={view} budget={budget} reducedMotion={reducedMotion} />
      <DistrictGlow view={view} />
      <HealEffect view={view} reducedMotion={reducedMotion} />
      <Sky ambience={view.ambience} clouds={view.clouds} islandRadius={radius} cameraDistance={fit.distance} storm={stormActive(view)} />
      <Villagers
        view={view}
        fitDistance={fit.distance}
        reducedMotion={reducedMotion}
        hovered={hovered}
        selected={selected}
        onHover={setHovered}
        onSelect={(p) => setSelected((cur) => (cur === p ? null : p))}
      />
      <PostFx tier={quality} ambience={view.ambience} fitDistance={fit.distance} controls={controls} />
      <OrbitControls ref={controls} enabled={!directing} target={[0, 0, 0]} minDistance={4} maxDistance={fit.distance * 2} maxPolarAngle={Math.PI / 2.1} />
      <CameraFocus controls={controls} reducedMotion={reducedMotion} />
      <DirectorRig active={directing} view={view} fitDistance={fit.distance} controls={controls} reducedMotion={reducedMotion} onDone={onDirectorDone} />
    </group>
  );
}

const ZOOM_STEP = 0.8;

export interface VillageSceneProps {
  view: VillageViewModel | null;
  quality?: QualityTier;
  /** Director_Mode is playing: the rig drives the camera, orbit input and the zoom buttons and stats card are off. */
  directing?: boolean;
  onDirectorDone?: () => void;
}

const noop = () => {};

export function VillageScene({ view, quality = "high", directing = false, onDirectorDone = noop }: VillageSceneProps) {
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
        {view && kitStatus === "ready" && <Island view={view} controls={controls} quality={quality} reducedMotion={reducedMotion} directing={directing} onDirectorDone={onDirectorDone} />}
      </Canvas>
      {view && !directing && <StatsCard view={view} />}
      {!directing && (
        <div style={{ position: "fixed", right: 12, bottom: 12, display: "flex", flexDirection: "column", gap: 6 }}>
          <button type="button" aria-label="Zoom in" className={UI_BUTTON_CLASS} onClick={() => zoom(ZOOM_STEP)}>
            +
          </button>
          <button type="button" aria-label="Zoom out" className={UI_BUTTON_CLASS} onClick={() => zoom(1 / ZOOM_STEP)}>
            −
          </button>
        </div>
      )}
      {loading.visible && (
        <div role={kitStatus === "error" ? "alert" : "status"} aria-live="polite" style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", background: "#05090a", color: "#d7e3df", fontFamily: "Georgia, serif", fontSize: 22, letterSpacing: "0.04em" }}>
          {loading.message}
        </div>
      )}
    </>
  );
}
