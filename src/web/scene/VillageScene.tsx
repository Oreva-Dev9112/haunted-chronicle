import { ShadowDepthClasses } from "./ShadowDepthClasses";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { CASTLE_TILE, hexDistance } from "@core/layout";
import { WATER_RING_WIDTH, tileWorld } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { loadKit, sceneKitStatus, useKit, type SceneKitStatus } from "./kit";
import { Villagers } from "./Citizen";
import { HEX_SIZE } from "./tiles";
import { StatsCard } from "../ui/StatsCard";
import { Houses } from "./Houses";
import { HouseStates } from "./HouseStates";
import { FreedDecor } from "./FreedDecor";
import { CursedMarkers } from "./CursedMarkers";
import { DeathScene } from "./DeathScene";
import { Scenery } from "./Scenery";
import { WorldDetails } from "./WorldDetails";
import { CastleSquare, VillagePaths } from "./VillagePaths";
import { GROUND_Y, cozyGrassColor, groundArrays } from "./sceneMath";
import { CursedAtmosphere } from "./CursedAtmosphere";
import { Sky } from "./Sky";
import { Rain } from "./Rain";
import { GroundFog } from "./GroundFog";
import { StormFx } from "./StormFx";
import { Bats } from "./Bats";
import { ChroniclerOrb, orbBaseHeight } from "./ChroniclerOrb";
import { CastleCrows } from "./CastleCrows";
import { AmbientLife } from "./AmbientLife";
import { particleBudget } from "./lifeMath";
import { PostFx } from "./PostFx";
import { StatsProbe } from "./StatsProbe";
import { dawnGround, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { DistrictGlow } from "./DistrictGlow";
import { HealEffect } from "./HealEffect";
import {
  CAMERA_NEAR,
  MAX_POLAR_ANGLE,
  MIN_CAMERA_DISTANCE,
  REFERENCE_FOV,
  cameraObstacles,
  defaultFraming,
  guardCamera,
  islandRadiusOf,
  orbKeepOut,
  orbKeepOutAt,
  type CameraObstacle,
  type OrbKeepOut,
  applyTargetClamp,
  targetLimitRadius,
} from "./camera";
import { installArrowPan, installSwipePan, type TargetLimit } from "./arrowPan";
import { CameraFocus } from "./CameraFocus";
import { endGlow } from "../state/focusGlow";
import { DirectorRig } from "./camera/DirectorMode";
import { useReducedMotion } from "../state/reducedMotion";
import { degradeParticleShare, pixelRatioFor, type DegradeLevel, type QualityTier } from "../state/quality";
import { AdaptiveQuality } from "./AdaptiveQuality";
import { PageVisibility } from "./PageVisibility";
import { WarmupDriver } from "./Warmup";
import { Spiders } from "./Spiders";
import { WARM_DONE, nextWarmStep, warmViewFor } from "./warmupPlan";
import { getOrbWatch } from "../state/orbWatch";
import { resetStormClock } from "../state/storm";
import { resetStormFx } from "../state/stormFx";
import { loadingPresentation } from "../state/loading";
import { stormActive } from "../state/storm";
import { UI_BUTTON_CLASS } from "../ui/theme";

const NIGHT_GROUND = "#34483f";
const NIGHT_GROUND_DARK = "#202c29";
const NIGHT_GROUND_FREED = "#465442";
const NIGHT_GROUND_SICK = "#343633";
/**
 * The grass is one merged mesh (groundArrays): shared hex corners, per-vertex colours blended
 * across tile edges, flat with every normal up. One draw call and no seams, edge lines or
 * shading steps between tiles at any zoom, in both views.
 */
const GROUND_MATERIAL = new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: 1, metalness: 0 });

interface Item {
  tile: Tile;
  color: THREE.Color;
}

function Ground({ items }: { items: Item[] }) {
  const geometry = useMemo(() => {
    const arrays = groundArrays(items.map((it) => ({ tile: it.tile, color: [it.color.r, it.color.g, it.color.b] as const })), HEX_SIZE, GROUND_Y);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
    g.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
    g.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
    g.computeBoundingSphere();
    return g;
  }, [items]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (items.length === 0) return null;
  return <mesh name="ground" geometry={geometry} material={GROUND_MATERIAL} receiveShadow />;
}

function Island({
  view,
  controls,
  quality,
  degrade,
  reducedMotion,
  directing,
  onDirectorDone,
}: {
  view: VillageViewModel;
  controls: React.RefObject<OrbitControlsImpl | null>;
  quality: QualityTier;
  degrade: DegradeLevel;
  reducedMotion: boolean;
  directing: boolean;
  onDirectorDone: () => void;
}) {
  const camera = useThree((st) => st.camera);
  const aspect = useThree((st) => st.size.width / Math.max(st.size.height, 1));
  const viewportH = useThree((st) => st.size.height);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const dawn = useDawnSelector(quantiseDawn);
  // Degrade level 3 halves the fog puffs, rain streaks and splash rings (task 23.20).
  const share = degradeParticleShare(degrade);
  const budget = useMemo(() => particleBudget(quality, reducedMotion, share), [quality, reducedMotion, share]);
  const radius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);

  // Grass under the whole island, tinted per district. Houses, scenery and water are separate components.
  const ground = useMemo(() => {
    const districtIndex = new Map(view.districts.map((d, i) => [d.id, i]));
    const key = (t: Tile) => `${t.q},${t.r}`;
    const byKey = new Map<string, Item>();
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    const day = view.ambience === "day";
    for (const c of view.citizens) {
      let color: THREE.Color;
      if (day) {
        color = new THREE.Color(cozyGrassColor(c.tile, districtIndex.get(c.districtId) ?? 0));
      } else {
        const district = districts.get(c.districtId);
        const base = district?.redGlow ? NIGHT_GROUND_SICK : district?.dark ? NIGHT_GROUND_DARK : district?.decor !== null ? NIGHT_GROUND_FREED : NIGHT_GROUND;
        color = new THREE.Color(dawnGround(base, cozyGrassColor(c.tile, districtIndex.get(c.districtId) ?? 0), dawn));
      }
      byKey.set(key(c.tile), { tile: c.tile, color });
    }
    const tiles: Item[] = [];
    for (let q = -radius; q <= radius; q++) {
      for (let r = -radius; r <= radius; r++) {
        const t = { q, r };
        if (hexDistance(CASTLE_TILE, t) > radius) continue;
        tiles.push(byKey.get(key(t)) ?? { tile: t, color: day ? new THREE.Color(cozyGrassColor(t)) : new THREE.Color(dawnGround(NIGHT_GROUND, cozyGrassColor(t), dawn)) });
      }
    }
    return tiles;
  }, [view.citizens, view.districts, view.ambience, radius, dawn]);

  // God view: fit the whole island on load and whenever the island size changes; the castle sits below the title.
  const fitted = useRef(0);
  const fit = defaultFraming(radius + WATER_RING_WIDTH - 0.5, (camera as THREE.PerspectiveCamera).fov ?? REFERENCE_FOV, aspect, viewportH);
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c || fitted.current === radius) return;
    fitted.current = radius;
    c.target.set(...fit.target);
    camera.position.set(...fit.position);
    camera.lookAt(...fit.target);
    c.update();
  }, [radius, camera, controls, fit.position, fit.target]);
  const limit = useMemo<TargetLimit>(() => {
    const [cx, cz] = tileWorld(CASTLE_TILE);
    return { cx, cz, r: targetLimitRadius(radius) };
  }, [radius]);
  const obstacles = useMemo(() => cameraObstacles(view.citizens), [view.citizens]);
  // The orb's keep-out applies in both views and phases (the orb is drawn only when `chronicler` is set),
  // so the camera limits never jump when the curse falls or the preview changes.
  const kit = useKit();
  const fov = (camera as THREE.PerspectiveCamera).fov ?? REFERENCE_FOV;
  const orb = useMemo(() => orbKeepOut(orbBaseHeight(kit), fov), [kit, fov]);

  return (
    <group>
      {/* First, so the shared storm frame is written before the sky, bolts, windows and eyes read it. */}
      <StormFx view={view} reducedMotion={reducedMotion} radius={radius} />
      <Ground items={ground} />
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
      <Spiders view={view} quality={quality} reducedMotion={reducedMotion} />
      <ChroniclerOrb view={view} reducedMotion={reducedMotion} quality={quality} />
      <CastleCrows view={view} />
      <AmbientLife view={view} budget={budget} reducedMotion={reducedMotion} />
      {view.ambience === "night" && <GroundFog view={view} quality={quality} radius={radius} reduced={reducedMotion} share={share} />}
      {view.ambience === "night" && <Rain active budget={budget} radius={radius} fitDistance={fit.distance} />}
      <DistrictGlow view={view} />
      <HealEffect view={view} reducedMotion={reducedMotion} />
      <Sky ambience={view.ambience} clouds={view.clouds} islandRadius={radius} cameraDistance={fit.distance} storm={stormActive(view)} />
      {/* Before the Villagers: it reads where the citizens stood while they still have their old positions. */}
      <DeathScene view={view} reducedMotion={reducedMotion} fitDistance={fit.distance} />
      <Villagers
        view={view}
        fitDistance={fit.distance}
        reducedMotion={reducedMotion}
        hovered={hovered}
        selected={selected}
        onHover={setHovered}
        onSelect={(p) => {
          endGlow();
          setSelected((cur) => (cur === p ? null : p));
        }}
      />
      <ShadowDepthClasses />
      <PostFx tier={quality} degrade={degrade} ambience={view.ambience} fitDistance={fit.distance} controls={controls} />
      <OrbitControls ref={controls} {...orbitControlsProps(directing, fit.distance)} />
      <ArrowPan controls={controls} directing={directing} limit={limit} />
      <CameraFocus controls={controls} reducedMotion={reducedMotion} />
      <DirectorRig active={directing} view={view} fitDistance={fit.distance} controls={controls} reducedMotion={reducedMotion} onDone={onDirectorDone} />
      <CameraGuard controls={controls} obstacles={obstacles} orb={orb} limit={limit} />
    </group>
  );
}

/**
 * Props for drei's OrbitControls, set out here so tests can pin them: drag turns, Shift-drag (or Ctrl/Meta, which
 * OrbitControls swaps ROTATE for PAN on) or right-drag moves on the ground plane (`screenSpacePanning` false), the
 * wheel and pinch zoom. Damping is off. Everything else is the library default. Pinned by tests/web/camera-controls.test.tsx.
 */
export function orbitControlsProps(directing: boolean, fitDistance: number) {
  return {
    enabled: !directing,
    minDistance: MIN_CAMERA_DISTANCE,
    maxDistance: fitDistance * 2,
    maxPolarAngle: MAX_POLAR_ANGLE,
    enableDamping: false,
    screenSpacePanning: false,
    mouseButtons: { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN },
    touches: { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN },
  };
}

/** Arrow keys and the two-finger swipe pan the camera (tasks 29.1, 29.5); off while typing and during Director_Mode. */
function ArrowPan({ controls, directing, limit }: { controls: React.RefObject<OrbitControlsImpl | null>; directing: boolean; limit: TargetLimit }) {
  const camera = useThree((st) => st.camera);
  const height = useThree((st) => st.size.height);
  const latest = useRef({ directing, height, limit });
  latest.current = { directing, height, limit };
  useEffect(
    () =>
      installArrowPan(window, () => ({
        controls: controls.current,
        camera: camera as THREE.PerspectiveCamera,
        directing: latest.current.directing,
        viewportHeight: latest.current.height,
        limit: latest.current.limit,
      })),
    [camera, controls],
  );
  // Two-finger swipe (task 29.5): capture phase on the canvas's parent, so it runs before OrbitControls' own wheel listener.
  const dom = useThree((st) => st.gl.domElement);
  useEffect(
    () =>
      installSwipePan(dom.parentElement ?? dom, dom, () => ({
        controls: controls.current,
        camera: camera as THREE.PerspectiveCamera,
        directing: latest.current.directing,
        viewportHeight: latest.current.height,
        limit: latest.current.limit,
      })),
    [camera, controls, dom],
  );
  return null;
}

/**
 * Runs after the orbit controls, focus glide and Director_Mode each frame: keeps the orbit target on
 * the ground plane (panning cannot sink it), lifts the camera out of any model and above the grass, and keeps it outside
 * the keep-out sphere of the orb wherever the orb is now.
 */
function CameraGuard({ controls, obstacles, orb, limit }: { controls: React.RefObject<OrbitControlsImpl | null>; obstacles: CameraObstacle[]; orb: OrbKeepOut; limit: TargetLimit }) {
  const camera = useThree((st) => st.camera);
  // The keep-out sphere follows the orb (task 23.24): one object, rewritten from the shared orb position every frame.
  const live = useMemo<OrbKeepOut>(() => ({ x: orb.x, y: orb.y, z: orb.z, r: orb.r }), [orb]);
  useFrame(() => {
    const at = getOrbWatch();
    orbKeepOutAt(at.x, at.y, at.z, orb.r, live);
    const c = controls.current;
    if (c && c.target.y < 0) {
      camera.position.y -= c.target.y;
      c.target.y = 0;
    }
    // Dragging cannot carry the orbit target off the island: pull it back and move the camera by the same vector.
    if (c) applyTargetClamp(c.target, camera.position, limit.cx, limit.cz, limit.r);
    const p = camera.position;
    const [x, y, z] = guardCamera([p.x, p.y, p.z], obstacles, live);
    if (x !== p.x || y !== p.y || z !== p.z) {
      p.set(x, y, z);
      // Orbit, focus glide and Director_Mode aimed the camera before this ran: aim it again.
      if (c) camera.lookAt(c.target);
    }
  });
  return null;
}

const ZOOM_STEP = 0.8;

export interface VillageSceneProps {
  view: VillageViewModel | null;
  quality?: QualityTier;
  /** Adaptive degrade level (0..3) applied on top of the tier; the scene reports a step through `onDegrade`. */
  degrade?: DegradeLevel;
  onDegrade?: (level: DegradeLevel) => void;
  /** The other projection (cozy when the cursed one is shown and the reverse): built once under the loading overlay to pre-compile its materials. */
  alternate?: VillageViewModel | null;
  /** Director_Mode is playing: the rig drives the camera, orbit input and the zoom buttons and stats card are off. */
  directing?: boolean;
  onDirectorDone?: () => void;
}

const noop = () => {};

export function VillageScene({ view, quality = "high", degrade = 0, onDegrade = noop, alternate = null, directing = false, onDirectorDone = noop }: VillageSceneProps) {
  const reducedMotion = useReducedMotion();
  const [kitStatus, setKitStatus] = useState<SceneKitStatus>("loading");
  useEffect(() => {
    let live = true;
    void loadKit().then((kit) => { if (live) setKitStatus(sceneKitStatus(kit)); });
    return () => { live = false; };
  }, []);
  const loading = loadingPresentation(kitStatus, reducedMotion);
  // Pre-compile warm-up under the loading overlay (task 23.20): shown view, other view, shown view again.
  const [warmStep, setWarmStep] = useState(0);
  const warming = view !== null && kitStatus === "ready" && warmStep < WARM_DONE;
  const hasAlternate = alternate !== null;
  const advanceWarm = (next: number) => {
    setWarmStep(next);
    // The warm view must leave no trace: back to a calm storm for a village that is still cozy.
    if (next >= WARM_DONE && view && view.ambience === "day") {
      resetStormClock();
      resetStormFx();
    }
  };
  const shownView = view && warming ? warmViewFor(warmStep, view, alternate) : view;
  // Pixel ratio per tier, followed through the Canvas `dpr` prop (no new canvas or composer).
  const [deviceRatio, setDeviceRatio] = useState(() => (typeof window === "undefined" ? 1 : window.devicePixelRatio));
  useEffect(() => {
    const sync = () => setDeviceRatio(window.devicePixelRatio);
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  const controls = useRef<OrbitControlsImpl | null>(null);
  const zoom = (factor: number) => {
    const c = controls.current;
    if (!c) return;
    const offset = c.object.position.clone().sub(c.target);
    const len = offset.length();
    if (len < 1e-6) return;
    // Clamp to the orbit limits, so "+" stops at the closest distance instead of passing it.
    const next = Math.min(Math.max(len * factor, c.minDistance), c.maxDistance);
    c.object.position.copy(c.target).add(offset.multiplyScalar(next / len));
    c.update();
  };
  return (
    <>
      <Canvas
        shadows
        camera={{ position: [0, 30, 27], fov: REFERENCE_FOV, near: CAMERA_NEAR, far: 1200 }}
        dpr={pixelRatioFor(quality, deviceRatio)}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        style={{ position: "fixed", inset: 0, background: "#061012", opacity: warming ? 0 : loading.sceneOpacity, transition: `opacity ${loading.transitionMs}ms ease` }}>
        <StatsProbe />
        <PageVisibility />
        <AdaptiveQuality tier={quality} level={degrade} onLevel={onDegrade} warming={warming || kitStatus !== "ready"} />
        {warming && <WarmupDriver step={warmStep} nextStep={nextWarmStep(warmStep, hasAlternate)} onStep={advanceWarm} />}
        {shownView && kitStatus === "ready" && <Island view={shownView} controls={controls} quality={quality} degrade={degrade} reducedMotion={reducedMotion} directing={directing} onDirectorDone={onDirectorDone} />}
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
      {(loading.visible || warming) && (
        <div role={kitStatus === "error" ? "alert" : "status"} aria-live="polite" style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", background: "#05090a", color: "#d7e3df", fontFamily: "Georgia, serif", fontSize: 22, letterSpacing: "0.04em" }}>
          {loading.message ?? "The village is waking…"}
        </div>
      )}
    </>
  );
}
