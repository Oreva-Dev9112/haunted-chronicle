import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import type { CitizenView, Expression, VillageViewModel } from "@core/view";
import { FACE_ACTIVE_SCALE, FACE_SIZE } from "./sceneMath";
import {
  INITIAL_MOTION,
  citizenMood,
  citizenPose,
  detectFreed,
  districtGathering,
  newPose,
  nextMotionState,
  villagerHeight,
  villagerLayout,
  walkNetwork,
  type CitizenRoute,
  type MotionState,
} from "./walking";

/**
 * Layer that holds faces. With the composer, the camera leaves this layer out, so the main render,
 * the normal pass (SSAO) and the depth texture (ink outline) never see faces; PostFx's FacePass draws
 * them into the composer after SSAO and the ink outline. Without the composer the camera sees it.
 */
export const FACE_LAYER = 1;
/** Faces draw after the other transparent things (glow discs), so nothing is added on top of them. */
export const FACE_RENDER_ORDER = 10;
const HUE_STEPS = 24;
const SICK_SKIN = "#c9d8a0";
const INK = "#3a2218";
const OUTLINE = "#b9825a";
const textures = new Map<string, THREE.CanvasTexture>();

export { FACE_SIZE };

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function eyes(g: CanvasRenderingContext2D, expression: Expression): void {
  for (const x of [40, 88]) {
    if (expression === "sick") {
      g.strokeStyle = INK;
      g.lineWidth = 6;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x - 9, 48);
      g.lineTo(x + 9, 66);
      g.moveTo(x + 9, 48);
      g.lineTo(x - 9, 66);
      g.stroke();
    } else if (expression === "praying") {
      g.strokeStyle = INK;
      g.lineWidth = 6;
      g.lineCap = "round";
      g.beginPath();
      g.arc(x, 58, 9, 1.1 * Math.PI, 1.9 * Math.PI);
      g.stroke();
    } else {
      const r = expression === "scared" ? 13 : 11;
      disc(g, x, 58, r, "#ffffff");
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.stroke();
      disc(g, x + 1, 59, expression === "scared" ? 3.5 : 7, INK);
      if (expression === "happy") disc(g, x + 3, 55, 2.5, "#ffffff");
    }
  }
}

function mouth(g: CanvasRenderingContext2D, expression: Expression): void {
  g.strokeStyle = INK;
  g.fillStyle = INK;
  g.lineWidth = 6;
  g.lineCap = "round";
  g.beginPath();
  if (expression === "happy") {
    g.arc(64, 78, 16, 0.1 * Math.PI, 0.9 * Math.PI);
    g.stroke();
  } else if (expression === "scared") {
    g.ellipse(64, 92, 9, 12, 0, 0, Math.PI * 2);
    g.fill();
  } else if (expression === "sick") {
    g.moveTo(46, 94);
    g.quadraticCurveTo(55, 86, 64, 94);
    g.quadraticCurveTo(73, 102, 82, 94);
    g.stroke();
  } else {
    g.moveTo(54, 92);
    g.lineTo(74, 92);
    g.stroke();
  }
}

export interface Pastel {
  /** Hue in degrees, snapped to one of 24 steps so textures can be shared. */
  hue: number;
  saturation: number;
  lightness: number;
  css: string;
}

/** Soft pastel colour for a citizen seed. Pure: the same seed always gives the same colour. */
export function pastelColor(seed: number): Pastel {
  const raw = (Math.abs(Math.trunc(seed)) * 137.508) % 360; // golden-angle spread
  const hue = (Math.round(raw / (360 / HUE_STEPS)) * (360 / HUE_STEPS)) % 360;
  const saturation = 55;
  const lightness = 75;
  return { hue, saturation, lightness, css: `hsl(${hue}, ${saturation}%, ${lightness}%)` };
}

/** Bubbly round face with a soft outline. One texture per pastel hue and expression (at most 24 x 5). */
function faceTexture(seed: number, expression: Expression): THREE.CanvasTexture {
  const skin = expression === "sick" ? SICK_SKIN : pastelColor(seed).css;
  const key = `${skin}|${expression}`;
  const hit = textures.get(key);
  if (hit) return hit;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    // soft outline: wide translucent ring under the skin disc
    disc(g, 64, 64, 60, "rgba(185,130,90,0.35)");
    disc(g, 64, 64, 55, OUTLINE);
    disc(g, 64, 64, 51, skin);
    if (expression !== "sick") {
      disc(g, 30, 80, 9, "rgba(255,120,120,0.35)");
      disc(g, 98, 80, 9, "rgba(255,120,120,0.35)");
    }
    eyes(g, expression);
    mouth(g, expression);
    if (expression === "scared") {
      // Sweat drop: a small filled tear inside the rim (a stroke here crossed the outline).
      g.fillStyle = "#6fb4e8";
      g.beginPath();
      g.moveTo(96, 26);
      g.quadraticCurveTo(103, 36, 101, 40);
      g.arc(96, 40, 5, 0, Math.PI, false);
      g.quadraticCurveTo(89, 36, 96, 26);
      g.closePath();
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.set(key, tex);
  return tex;
}


let blobTexture: THREE.CanvasTexture | undefined;
function shadowTexture(): THREE.CanvasTexture {
  if (blobTexture) return blobTexture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(0,0,0,0.45)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  blobTexture = new THREE.CanvasTexture(canvas);
  return blobTexture;
}

const BODY_GEOMETRY = new THREE.SphereGeometry(1, 18, 12);
const BLOB_GEOMETRY = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const SICK_BODY = new THREE.Color("#d9443a");
/** Hidden instances keep a tiny, invertible scale so raycasting stays well defined. */
const HIDDEN_SCALE = 1e-4;

/** Latest villager positions, refreshed every frame (for crows and other ambient life). */
export interface VillagerPositions {
  paths: string[];
  x: Float32Array;
  z: Float32Array;
  visible: Uint8Array;
}
const positions: VillagerPositions = { paths: [], x: new Float32Array(0), z: new Float32Array(0), visible: new Uint8Array(0) };
export function getVillagerPositions(): Readonly<VillagerPositions> {
  return positions;
}

export interface VillagersProps {
  view: VillageViewModel;
  /** Fitted (default wide view) camera distance; villagers are sized against it. */
  fitDistance: number;
  reducedMotion: boolean;
  hovered: string | null;
  selected: string | null;
  onHover: (path: string | null) => void;
  onSelect: (path: string) => void;
}

interface FaceProps {
  citizen: CitizenView;
  night: boolean;
  register: (path: string, sprite: THREE.Sprite | null) => void;
  onHover: (path: string | null) => void;
  onSelect: (path: string) => void;
}

/** One camera-facing face sprite on the face layer (drawn by PostFx's FacePass, free of SSAO and ink). */
function Face({ citizen, night, register, onHover, onSelect }: FaceProps) {
  const map = useMemo(() => faceTexture(citizen.seed, citizen.expression), [citizen.seed, citizen.expression]);
  return (
    <sprite
      ref={(s) => {
        s?.layers.set(FACE_LAYER);
        register(citizen.path, s);
      }}
      renderOrder={FACE_RENDER_ORDER}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(citizen.path);
      }}
      onPointerOut={() => onHover(null)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(citizen.path);
      }}
    >
      {/* World-space sprite: shrinks with distance, fogged like its house by day (not at night), hidden by houses in front (depthTest) but writes no depth. */}
      <spriteMaterial key={night ? "n" : "d"} map={map} transparent depthTest depthWrite={false} toneMapped={false} fog={!night} />
    </sprite>
  );
}

const m4 = new THREE.Matrix4();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const q4 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const NO_ROTATION = new THREE.Quaternion();

/**
 * Every citizen: a small pastel body (one InstancedMesh, per-instance colour, casting a tiny shadow),
 * a contact shadow blob (instanced) and its face sprite. They stroll, huddle, limp home or gather
 * by the lantern according to the pure poses in walking.ts; all moved in one useFrame.
 */
export function Villagers({ view, fitDistance, reducedMotion, hovered, selected, onHover, onSelect }: VillagersProps) {
  const clock = useThree((st) => st.clock);
  const shadow = useMemo(shadowTexture, []);
  const blobMaterial = useMemo(() => new THREE.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false }), [shadow]);
  const bodyMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.78, metalness: 0 }), []);
  useEffect(() => () => { blobMaterial.dispose(); bodyMaterial.dispose(); }, [blobMaterial, bodyMaterial]);
  const bodies = useRef<THREE.InstancedMesh>(null);
  const blobs = useRef<THREE.InstancedMesh>(null);
  const tip = useRef<THREE.Group>(null);
  const sprites = useRef(new Map<string, THREE.Sprite>());
  const register = useMemo(() => (path: string, s: THREE.Sprite | null) => {
    if (s) sprites.current.set(path, s);
    else sprites.current.delete(path);
  }, []);
  const layout = villagerLayout(villagerHeight(fitDistance));
  const network = useMemo(() => walkNetwork(view), [view.citizens, view.districts]);
  const states = useRef(new Map<string, { route: CitizenRoute; state: MotionState }>());
  const prevView = useRef<VillageViewModel | null>(null);
  const pose = useMemo(newPose, []);
  const citizens = view.citizens;

  // Moods follow the view; transitions start from wherever the citizen stands now.
  useLayoutEffect(() => {
    const t = clock.elapsedTime * 1000;
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    const next = new Map<string, { route: CitizenRoute; state: MotionState }>();
    for (const c of view.citizens) {
      const route = network.routes.get(c.path)!;
      const old = states.current.get(c.path);
      const sameRoute = old && old.route.door[0] === route.door[0] && old.route.door[1] === route.door[1];
      const prev = sameRoute ? old.state : INITIAL_MOTION;
      const mood = citizenMood(c, districts.get(c.districtId));
      next.set(c.path, { route, state: mood === prev.mood && sameRoute ? prev : nextMotionState(route, prev, mood, t) });
    }
    for (const id of detectFreed(prevView.current, view)) {
      for (const [path, plan] of districtGathering(network, view, id)) {
        const entry = next.get(path);
        if (entry && entry.state.mood === "stroll") entry.state = nextMotionState(entry.route, entry.state, "stroll", t, plan);
      }
    }
    states.current = next;
    prevView.current = view;
    positions.paths = view.citizens.map((c) => c.path);
    positions.x = new Float32Array(view.citizens.length);
    positions.z = new Float32Array(view.citizens.length);
    positions.visible = new Uint8Array(view.citizens.length);
  }, [view, network, clock]);

  // Body colours: the pastel of the seed, tinted red while Sick.
  useLayoutEffect(() => {
    const mesh = bodies.current;
    if (!mesh) return;
    const color = new THREE.Color();
    citizens.forEach((c, i) => {
      const p = pastelColor(c.seed);
      color.setHSL(p.hue / 360, p.saturation / 100, p.lightness / 100);
      if (c.redTint) color.lerp(SICK_BODY, 0.6);
      mesh.setColorAt(i, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [citizens]);

  useFrame(() => {
    const body = bodies.current;
    const blob = blobs.current;
    if (!body || !blob) return;
    const t = clock.elapsedTime * 1000;
    const active = hovered ?? selected;
    const shown = selected ?? hovered;
    for (let i = 0; i < citizens.length; i++) {
      const c = citizens[i]!;
      const entry = states.current.get(c.path);
      if (!entry) continue;
      citizenPose(entry.route, entry.state, t, reducedMotion, pose);
      const k = pose.visible ? Math.max(pose.scale, HIDDEN_SCALE) : HIDDEN_SCALE;
      const y = pose.y + pose.bob;
      q4.setFromAxisAngle(UP, pose.heading);
      m4.compose(v3.set(pose.x, y + layout.bodyY * k, pose.z), q4, s3.set(layout.bodyRadius * k, layout.bodyHalfHeight * k, layout.bodyRadius * k));
      body.setMatrixAt(i, m4);
      const b = layout.bodyRadius * 2.6 * k * (1 - Math.min(pose.bob * 4, 0.5));
      m4.compose(v3.set(pose.x, pose.y + 0.01, pose.z), NO_ROTATION, s3.set(b, 1, b));
      blob.setMatrixAt(i, m4);
      const sprite = sprites.current.get(c.path);
      if (sprite) {
        sprite.visible = pose.visible && pose.scale > 0.02;
        const size = layout.faceSize * k * (c.path === active ? FACE_ACTIVE_SCALE : 1);
        const side = (Math.sin(pose.heading) * 0.12 + pose.look * 0.1) * layout.faceSize;
        sprite.position.set(pose.x + side, y + layout.faceY * k, pose.z);
        sprite.scale.set(size, size, size);
      }
      if (c.path === shown && tip.current) tip.current.position.set(pose.x, y + layout.height + 0.25, pose.z);
      if (i < positions.x.length) {
        positions.x[i] = pose.x;
        positions.z[i] = pose.z;
        positions.visible[i] = pose.visible ? 1 : 0;
      }
    }
    body.instanceMatrix.needsUpdate = true;
    blob.instanceMatrix.needsUpdate = true;
  });

  const pick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (e.instanceId !== undefined && citizens[e.instanceId]) onHover(citizens[e.instanceId]!.path);
  };
  const night = view.ambience === "night";
  const shown = citizens.find((c) => c.path === (selected ?? hovered));
  if (citizens.length === 0) return null;
  return (
    <group name="villagers">
      <instancedMesh
        key={`b${citizens.length}`}
        ref={bodies}
        args={[BODY_GEOMETRY, bodyMaterial, citizens.length]}
        castShadow
        frustumCulled={false}
        onPointerOver={pick}
        onPointerMove={pick}
        onPointerOut={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) onSelect(citizens[e.instanceId]!.path);
        }}
      />
      <instancedMesh key={`s${citizens.length}`} ref={blobs} args={[BLOB_GEOMETRY, blobMaterial, citizens.length]} frustumCulled={false} raycast={() => null} />
      {citizens.map((c) => (
        <Face key={c.path} citizen={c} night={night} register={register} onHover={onHover} onSelect={onSelect} />
      ))}
      {shown && (
        <group ref={tip}>
          <Html center style={{ pointerEvents: "none" }}>
            <div
              role="tooltip"
              style={{
                background: "rgba(20,14,10,0.9)",
                color: "#fff4e0",
                padding: "4px 8px",
                borderRadius: 6,
                font: "12px system-ui, sans-serif",
                whiteSpace: "nowrap",
              }}
            >
              <strong>{shown.name}</strong>
              <div>{shown.path}</div>
            </div>
          </Html>
        </group>
      )}
    </group>
  );
}
