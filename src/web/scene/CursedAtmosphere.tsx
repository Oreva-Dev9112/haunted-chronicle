import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { buildCursedSceneDescriptors, type GroundPatch, type GraveyardProp, type MistPatch, type WindowDescriptor } from "@core/cursed-scene";
import { tileHeight } from "@core/scenery";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { islandRadiusOf } from "./camera";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { getStormFrame } from "../state/stormFx";
import { WindowEyes } from "./WindowEyes";

const PLANE = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const PATCH_MATERIALS = {
  deadGrass: new THREE.MeshStandardMaterial({ color: "#42483a", roughness: 1, polygonOffset: true, polygonOffsetFactor: -5 }),
  mud: new THREE.MeshStandardMaterial({ color: "#2d2924", roughness: 1, polygonOffset: true, polygonOffsetFactor: -5 }),
};
const WINDOW_GEOMETRY = new THREE.PlaneGeometry(0.16, 0.22);
const WINDOW_MATERIAL = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true });
const EMBER_GEOMETRY = new THREE.CircleGeometry(0.38, 16).rotateX(-Math.PI / 2);
const EMBER_MATERIAL = new THREE.MeshBasicMaterial({ color: "#a72718", transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const PROP_FALLBACK: KitPart = { geometry: new THREE.BoxGeometry(0.25, 0.45, 0.15).translate(0, 0.225, 0), material: new THREE.MeshStandardMaterial({ color: "#626665", roughness: 1 }) };
const WINDOW_FLASH = new THREE.Color("#fff1c8");
const WINDOW_COLORS = {
  freed: new THREE.Color("#ffc85a"), sick: new THREE.Color("#6f1712"), dark: new THREE.Color("#141817"), dim: new THREE.Color("#26332f"),
} as const;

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
    const list = lights.current;
    for (let index = 0; index < list.length; index++) { const light = list[index]; if (light) light.intensity = reduced ? 0.55 : 0.5 + Math.sin(clock.elapsedTime * 1.7 + index * 2.1) * 0.08; }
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
    for (let r = 0; r < rare.length; r++) { const index = rare[r]!; const base = WINDOW_COLORS[windows[index]!.state]; flickerColor.copy(base).multiplyScalar(bright); mesh.setColorAt(index, flickerColor); }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  // A strike on a newly sick house flashes that house's window (and only that one), then restores its colour.
  const byPath = useMemo(() => new Map(windows.map((window, index) => [window.path, index] as const)), [windows]);
  const lit = useRef<number[]>([]);
  const flashColor = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const mesh = windowsRef.current; if (!mesh) return;
    const frame = getStormFrame();
    let dirty = false;
    for (const index of lit.current) { mesh.setColorAt(index, WINDOW_COLORS[windows[index]!.state]); dirty = true; }
    lit.current.length = 0;
    for (let i = 0; i < frame.nWindows; i++) {
      const w = frame.windows[i]!; const index = byPath.get(w.path); if (index === undefined) continue;
      flashColor.copy(WINDOW_FLASH).multiplyScalar(w.level * 3.2); mesh.setColorAt(index, flashColor); lit.current.push(index); dirty = true;
    }
    if (dirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return <group name="cursed-windows">
    {windows.length > 0 && <instancedMesh ref={windowsRef} args={[WINDOW_GEOMETRY, WINDOW_MATERIAL, windows.length]} renderOrder={4} />}
    {sick.length > 0 && <instancedMesh ref={embersRef} args={[EMBER_GEOMETRY, EMBER_MATERIAL, sick.length]} renderOrder={2} />}
    {sick.slice(0, 8).map((window) => { const [x, z] = tileToWorld(window.tile); return <pointLight key={window.path} position={[x, 0.35, z]} color="#b62918" intensity={0.55} distance={1.45} decay={2} />; })}
  </group>;
}

/** Cursed-only world dressing. Paths and the Castle square are shared with cozy (VillagePaths, CastleSquare). */
export function CursedAtmosphere({ view }: { view: VillageViewModel }) {
  const kit = useKit(); const reduced = useReducedMotion(); const radius = islandRadiusOf(view);
  const scene = useMemo(() => buildCursedSceneDescriptors(view, radius), [view.citizens, view.districts, view.tombstones, radius]);
  if (view.ambience !== "night") return null;
  return <group name="cursed-atmosphere">
    <PatchInstances patches={scene.groundPatches} kind="deadGrass" />
    <PatchInstances patches={scene.groundPatches} kind="mud" />
    <Graveyard kit={kit} props={scene.props} reduced={reduced} />
    <Mist patches={scene.mist} reduced={reduced} />
    <WindowsAndEmbers windows={scene.windows} reduced={reduced} />
    <WindowEyes windows={scene.windows} reduced={reduced} />
  </group>;
}
