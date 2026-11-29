import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { buildCursedSceneDescriptors, type CursedPath, type GroundPatch, type GraveyardProp, type MistPatch, type WindowDescriptor } from "@core/cursed-scene";
import { CASTLE_TILE } from "@core/layout";
import { tileHeight } from "@core/scenery";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { islandRadiusOf } from "./camera";
import { useKit, type Kit, type KitPart } from "./kit";
import { HEX_SIZE, tileToWorld } from "./tiles";

const PLANE = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const PATH_MATERIAL = new THREE.MeshStandardMaterial({ color: "#251c17", roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4 });
const PATCH_MATERIALS = {
  deadGrass: new THREE.MeshStandardMaterial({ color: "#42483a", roughness: 1, polygonOffset: true, polygonOffsetFactor: -5 }),
  mud: new THREE.MeshStandardMaterial({ color: "#2d2924", roughness: 1, polygonOffset: true, polygonOffsetFactor: -5 }),
};
const COURTYARD_MATERIAL = new THREE.MeshStandardMaterial({ color: "#545a5b", roughness: 0.98, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4 });
const COURTYARD_GEOMETRY = new THREE.CircleGeometry(HEX_SIZE * 2.28, 48).rotateX(-Math.PI / 2);
const WINDOW_GEOMETRY = new THREE.PlaneGeometry(0.16, 0.22);
const WINDOW_MATERIAL = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, toneMapped: false, side: THREE.DoubleSide });
const EMBER_GEOMETRY = new THREE.CircleGeometry(0.38, 16).rotateX(-Math.PI / 2);
const EMBER_MATERIAL = new THREE.MeshBasicMaterial({ color: "#a72718", transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const PROP_FALLBACK: KitPart = { geometry: new THREE.BoxGeometry(0.25, 0.45, 0.15).translate(0, 0.225, 0), material: new THREE.MeshStandardMaterial({ color: "#626665", roughness: 1 }) };
const WINDOW_COLORS = {
  freed: new THREE.Color("#ffc85a"), sick: new THREE.Color("#6f1712"), dark: new THREE.Color("#141817"), dim: new THREE.Color("#26332f"),
} as const;

interface Segment { x: number; z: number; y: number; rotation: number; length: number; width: number }
function splitPath(path: CursedPath): Segment[] {
  const [ax, az] = tileToWorld(path.from); const [bx, bz] = tileToWorld(path.to);
  const dx = bx - ax; const dz = bz - az; const length = Math.hypot(dx, dz) || 1;
  const mx = (ax + bx) / 2 + (-dz / length) * path.bend;
  const mz = (az + bz) / 2 + (dx / length) * path.bend;
  const points = [[ax, az], [mx, mz], [bx, bz]] as const;
  return [0, 1].map((index) => {
    const [x0, z0] = points[index]!; const [x1, z1] = points[index + 1]!;
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, y: 0.065, rotation: Math.atan2(x1 - x0, z1 - z0), length: Math.hypot(x1 - x0, z1 - z0), width: path.width };
  });
}

function PathInstances({ paths }: { paths: readonly CursedPath[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const segments = useMemo(() => paths.flatMap(splitPath), [paths]);
  useLayoutEffect(() => {
    const mesh = ref.current; if (!mesh) return;
    const matrix = new THREE.Matrix4(); const quaternion = new THREE.Quaternion(); const up = new THREE.Vector3(0, 1, 0); const position = new THREE.Vector3(); const scale = new THREE.Vector3();
    segments.forEach((segment, index) => {
      quaternion.setFromAxisAngle(up, segment.rotation);
      position.set(segment.x, segment.y, segment.z); scale.set(segment.width, 1, Math.max(segment.length + 0.06, 0.05));
      matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  }, [segments]);
  if (segments.length === 0) return null;
  return <instancedMesh ref={ref} args={[PLANE, PATH_MATERIAL, segments.length]} receiveShadow renderOrder={2} />;
}

function PatchInstances({ patches, kind }: { patches: readonly GroundPatch[]; kind: GroundPatch["kind"] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const selected = useMemo(() => patches.filter((patch) => patch.kind === kind), [patches, kind]);
  useLayoutEffect(() => {
    const mesh = ref.current; if (!mesh) return;
    const matrix = new THREE.Matrix4(); const quaternion = new THREE.Quaternion(); const up = new THREE.Vector3(0, 1, 0); const position = new THREE.Vector3(); const scale = new THREE.Vector3();
    selected.forEach((patch, index) => {
      const [x, z] = tileToWorld(patch.tile); quaternion.setFromAxisAngle(up, patch.rotation * Math.PI / 3);
      position.set(x, 0.045, z); scale.set(patch.scale * 1.4, 1, patch.scale * 0.55); matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  }, [selected]);
  if (selected.length === 0) return null;
  return <instancedMesh ref={ref} args={[PLANE, PATCH_MATERIALS[kind], selected.length]} receiveShadow renderOrder={1} />;
}

function propParts(kit: Kit, model: number): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [PROP_FALLBACK];
  const parts = kit.parts(model); return parts.length > 0 ? parts : [PROP_FALLBACK];
}
function PropInstances({ part, props }: { part: KitPart; props: readonly GraveyardProp[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current; if (!mesh) return;
    const matrix = new THREE.Matrix4(); const quaternion = new THREE.Quaternion(); const up = new THREE.Vector3(0, 1, 0); const position = new THREE.Vector3(); const scale = new THREE.Vector3();
    props.forEach((prop, index) => {
      const [x, z] = tileToWorld(prop.tile); quaternion.setFromAxisAngle(up, prop.rotation * Math.PI / 3); position.set(x, tileHeight(prop.tile), z); scale.setScalar(prop.scale); matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  }, [props]);
  return <instancedMesh ref={ref} args={[part.geometry, part.material as THREE.Material, props.length]} castShadow receiveShadow />;
}
function Graveyard({ kit, props, reduced }: { kit: Kit; props: readonly GraveyardProp[]; reduced: boolean }) {
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const groups = useMemo(() => {
    const result = new Map<number, GraveyardProp[]>();
    for (const prop of props) { const list = result.get(prop.model) ?? []; list.push(prop); result.set(prop.model, list); }
    return result;
  }, [props]);
  const candles = useMemo(() => props.filter((prop) => prop.candle).slice(0, 4), [props]);
  useFrame(({ clock }) => {
    lights.current.forEach((light, index) => { if (light) light.intensity = reduced ? 0.55 : 0.5 + Math.sin(clock.elapsedTime * 1.7 + index * 2.1) * 0.08; });
  });
  return <group name="problem-graveyards">
    {[...groups].map(([model, items]) => propParts(kit, model).map((part, index) => <PropInstances key={`${model}:${index}`} part={part} props={items} />))}
    {candles.map((prop, index) => { const [x, z] = tileToWorld(prop.tile); return <pointLight key={`${prop.districtId}:${index}`} ref={(light) => { lights.current[index] = light; }} position={[x, 0.45, z]} color="#ff8a2b" intensity={0.55} distance={2.2} decay={2} />; })}
  </group>;
}

function makeMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128; const context = canvas.getContext("2d");
  if (context) { const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62); gradient.addColorStop(0, "rgba(210,225,218,.5)"); gradient.addColorStop(0.65, "rgba(155,178,170,.2)"); gradient.addColorStop(1, "rgba(120,150,143,0)"); context.fillStyle = gradient; context.fillRect(0, 0, 128, 128); }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; return texture;
}
function Mist({ patches, reduced }: { patches: readonly MistPatch[]; reduced: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null); const group = useRef<THREE.Group>(null);
  const texture = useMemo(makeMistTexture, []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ map: texture, color: "#9ab0aa", transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.NormalBlending }), [texture]);
  useEffect(() => () => { material.dispose(); texture.dispose(); }, [material, texture]);
  const layers = useMemo(() => patches.flatMap((patch) => patch.density >= 0.2 ? [{ patch, layer: 0 }, { patch, layer: 1 }] : [{ patch, layer: 0 }]), [patches]);
  useLayoutEffect(() => {
    const mesh = ref.current; if (!mesh) return; const matrix = new THREE.Matrix4(); const position = new THREE.Vector3(); const quaternion = new THREE.Quaternion(); const scale = new THREE.Vector3();
    layers.forEach(({ patch, layer }, index) => {
      position.set(patch.x + layer * 0.12, 0.16 + layer * 0.025 + index % 3 * 0.01, patch.z - layer * 0.08);
      const spread = patch.radius * (1 + layer * 0.08); scale.set(spread, spread, 1); matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  }, [layers]);
  useFrame(({ clock }) => { if (group.current) group.current.position.x = reduced ? 0 : Math.sin(clock.elapsedTime * 0.08) * 0.35; });
  if (layers.length === 0) return null;
  return <group ref={group} name="ground-mist"><instancedMesh ref={ref} args={[PLANE, material, layers.length]} renderOrder={3} /></group>;
}

function WindowsAndEmbers({ windows, reduced }: { windows: readonly WindowDescriptor[]; reduced: boolean }) {
  const windowsRef = useRef<THREE.InstancedMesh>(null); const embersRef = useRef<THREE.InstancedMesh>(null);
  const sick = useMemo(() => windows.filter((window) => window.state === "sick"), [windows]);
  const rare = useMemo(() => windows.map((window, index) => window.flicker ? index : -1).filter((index) => index >= 0), [windows]);
  const flickerColor = useMemo(() => new THREE.Color(), []);
  useLayoutEffect(() => {
    const mesh = windowsRef.current; if (!mesh) return; const matrix = new THREE.Matrix4(); const position = new THREE.Vector3(); const quaternion = new THREE.Quaternion(); const scale = new THREE.Vector3(1, 1, 1);
    windows.forEach((window, index) => { const [x, z] = tileToWorld(window.tile); position.set(x, tileHeight(window.tile) + 0.62, z + 0.52); matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix); mesh.setColorAt(index, WINDOW_COLORS[window.state]); });
    mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere();
  }, [windows]);
  useLayoutEffect(() => {
    const mesh = embersRef.current; if (!mesh) return; const matrix = new THREE.Matrix4(); const position = new THREE.Vector3(); const quaternion = new THREE.Quaternion(); const scale = new THREE.Vector3(1, 1, 1);
    sick.forEach((window, index) => { const [x, z] = tileToWorld(window.tile); position.set(x, 0.075, z); matrix.compose(position, quaternion, scale); mesh.setMatrixAt(index, matrix); });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  }, [sick]);
  useFrame(({ clock }) => {
    const mesh = windowsRef.current; if (!mesh || reduced || rare.length === 0) return;
    const bright = 0.72 + Math.sin(clock.elapsedTime * 0.9) * 0.12;
    rare.forEach((index) => { const state = windows[index]!.state; const base = WINDOW_COLORS[state]; flickerColor.copy(base).multiplyScalar(bright); mesh.setColorAt(index, flickerColor); });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return <group name="cursed-windows">
    {windows.length > 0 && <instancedMesh ref={windowsRef} args={[WINDOW_GEOMETRY, WINDOW_MATERIAL, windows.length]} renderOrder={4} />}
    {sick.length > 0 && <instancedMesh ref={embersRef} args={[EMBER_GEOMETRY, EMBER_MATERIAL, sick.length]} renderOrder={2} />}
    {sick.slice(0, 8).map((window) => { const [x, z] = tileToWorld(window.tile); return <pointLight key={window.path} position={[x, 0.35, z]} color="#b62918" intensity={0.55} distance={1.45} decay={2} />; })}
  </group>;
}

/** Cursed-only world dressing. Cozy never mounts this component, preserving the pass-1 day render. */
export function CursedAtmosphere({ view }: { view: VillageViewModel }) {
  const kit = useKit(); const reduced = useReducedMotion(); const radius = islandRadiusOf(view);
  const scene = useMemo(() => buildCursedSceneDescriptors(view, radius), [view.citizens, view.districts, view.tombstones, radius]);
  if (view.ambience !== "night") return null;
  const [x, z] = tileToWorld(CASTLE_TILE);
  return <group name="cursed-atmosphere">
    <PathInstances paths={scene.paths} />
    <PatchInstances patches={scene.groundPatches} kind="deadGrass" />
    <PatchInstances patches={scene.groundPatches} kind="mud" />
    <mesh geometry={COURTYARD_GEOMETRY} material={COURTYARD_MATERIAL} position={[x, 0.055, z]} receiveShadow renderOrder={1} />
    <Graveyard kit={kit} props={scene.props} reduced={reduced} />
    <Mist patches={scene.mist} reduced={reduced} />
    <WindowsAndEmbers windows={scene.windows} reduced={reduced} />
  </group>;
}
