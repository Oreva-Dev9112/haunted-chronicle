import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import type { CitizenView, Expression, VillageViewModel } from "@core/view";
import { FACE_SIZE } from "./sceneMath";
import { FACE_LAYOUT, faceCap, faceMatrix, facePatchGrid } from "./faceLayout";
import { ATLAS_CELL_UV, FACE_ATLAS_PX, FACE_CELL_PX, FACE_EXPRESSIONS, cellPixelOrigin, fillUvOffsets } from "./faceAtlas";
import { clampFrameDelta } from "../state/visibility";
import {
  BODY_PROFILE_STEPS,
  BODY_RADIAL_SEGMENTS,
  INITIAL_MOTION,
  beanProfile,
  bodyNormal,
  newFaceSpot,
  type BodyFrame,
  citizenMood,
  citizenPose,
  cachedCitizenPose,
  createPoseCache,
  copyCrowdEntry,
  createCrowd,
  detectFreed,
  districtGathering,
  gaitShape,
  newGaitShape,
  newPose,
  nextMotionState,
  stepCrowd,
  villagerHeight,
  villagerLayout,
  walkNetworkCached,
  walkNetworkKey,
  wallClear,
  wallGrid,
  type CitizenRoute,
  type Crowd,
  type MotionState,
  type PoseAt,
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
const INK = "#3a2218";
let atlasTexture: THREE.CanvasTexture | undefined;
/** Face marks no longer depend on the body colour: four expressions, in one atlas texture (task 23.20). */
export const FACE_TEXTURE_LIMIT = 4;

export { FACE_SIZE };

/** Canvas size of a face texture; marks are placed from FACE_LAYOUT (patch space, x right, y up, -0.5..0.5). */
const FACE_TEX = FACE_CELL_PX;
const fx = (x: number): number => (0.5 + x) * FACE_TEX;
const fy = (y: number): number => (0.5 - y) * FACE_TEX;
const fl = (v: number): number => v * FACE_TEX;

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function eyes(g: CanvasRenderingContext2D, expression: Expression): void {
  const { eyeX, eyeY, eyeRadius } = FACE_LAYOUT;
  const y = fy(eyeY);
  for (const sx of [-eyeX, eyeX]) {
    const x = fx(sx);
    if (expression === "sick") {
      const h = fl(eyeRadius * 0.85);
      g.strokeStyle = INK;
      g.lineWidth = fl(0.04);
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x - h, y - h);
      g.lineTo(x + h, y + h);
      g.moveTo(x + h, y - h);
      g.lineTo(x - h, y + h);
      g.stroke();
    } else if (expression === "praying") {
      g.strokeStyle = INK;
      g.lineWidth = fl(0.04);
      g.lineCap = "round";
      g.beginPath();
      g.arc(x, y + fl(eyeRadius * 0.4), fl(eyeRadius * 0.9), 1.1 * Math.PI, 1.9 * Math.PI);
      g.stroke();
    } else {
      const scared = expression === "scared";
      const r = fl(eyeRadius * (scared ? 1.18 : 1));
      disc(g, x, y, r, "#ffffff");
      g.strokeStyle = INK;
      g.lineWidth = fl(0.018);
      g.stroke();
      disc(g, x + fl(0.004), y + fl(0.006), scared ? fl(0.026) : r * 0.66, INK);
      if (expression === "happy") disc(g, x + r * 0.28, y - r * 0.3, r * 0.2, "#ffffff");
    }
  }
}

function mouth(g: CanvasRenderingContext2D, expression: Expression): void {
  const { mouthY, mouthWidth, mouthThickness } = FACE_LAYOUT;
  const cx = fx(0);
  const cy = fy(mouthY);
  const half = fl(mouthWidth / 2);
  g.strokeStyle = INK;
  g.fillStyle = INK;
  g.lineWidth = fl(mouthThickness);
  g.lineCap = "round";
  g.beginPath();
  if (expression === "happy") {
    // A smile arc from 0.1 pi to 0.9 pi: half the chord is r cos(0.1 pi); its visual middle is about 0.77 r below the arc centre.
    const r = half / Math.cos(0.1 * Math.PI);
    g.arc(cx, cy - 0.77 * r, r, 0.1 * Math.PI, 0.9 * Math.PI);
    g.stroke();
  } else if (expression === "scared") {
    g.ellipse(cx, cy + fl(0.03), half * 0.55, half * 0.75, 0, 0, Math.PI * 2);
    g.fill();
  } else if (expression === "sick") {
    g.moveTo(cx - half * 0.9, cy + fl(0.01));
    g.quadraticCurveTo(cx - half * 0.45, cy - fl(0.04), cx, cy + fl(0.01));
    g.quadraticCurveTo(cx + half * 0.45, cy + fl(0.06), cx + half * 0.9, cy + fl(0.01));
    g.stroke();
  } else {
    g.moveTo(cx - half * 0.6, cy);
    g.lineTo(cx + half * 0.6, cy);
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

/** Body colour: the seed's pastel about 13% darker, so the face marks on it read as one character. */
export function bodyColor(seed: number): { hue: number; saturation: number; lightness: number } {
  const p = pastelColor(seed);
  return { hue: p.hue, saturation: p.saturation, lightness: Math.round(p.lightness * 0.87 * 10) / 10 };
}

/** Draws one expression's marks (eyes, mouth, blush) into the current cell: 0..FACE_TEX on both axes. */
function drawFace(g: CanvasRenderingContext2D, expression: Expression): void {
  // Cheeks: pink blush, or a queasy green flush when sick, under the outer corners of the eyes.
  const cheek = expression === "sick" ? "rgba(120,170,70,0.6)" : "rgba(255,110,120,0.5)";
  disc(g, fx(-FACE_LAYOUT.cheekX), fy(FACE_LAYOUT.cheekY), fl(FACE_LAYOUT.cheekRadius), cheek);
  disc(g, fx(FACE_LAYOUT.cheekX), fy(FACE_LAYOUT.cheekY), fl(FACE_LAYOUT.cheekRadius), cheek);
  eyes(g, expression);
  mouth(g, expression);
  if (expression === "scared") {
    // Small sweat drop above the right eye.
    const x = fx(FACE_LAYOUT.eyeX);
    const y = fy(FACE_LAYOUT.eyeY + 0.2);
    g.fillStyle = "#6fb4e8";
    g.beginPath();
    g.moveTo(x, y - fl(0.05));
    g.quadraticCurveTo(x + fl(0.04), y, x + fl(0.03), y + fl(0.02));
    g.arc(x, y + fl(0.02), fl(0.03), 0, Math.PI, false);
    g.quadraticCurveTo(x - fl(0.04), y, x, y - fl(0.05));
    g.closePath();
    g.fill();
  }
}

/** The one face atlas: a 2 x 2 grid of the four expressions on a transparent background, for the curved patch. */
function faceAtlas(): THREE.CanvasTexture {
  if (atlasTexture) return atlasTexture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = FACE_ATLAS_PX;
  const g = canvas.getContext("2d");
  if (g) {
    for (const expression of FACE_EXPRESSIONS) {
      const o = cellPixelOrigin(expression);
      g.save();
      g.beginPath();
      g.rect(o.x, o.y, FACE_TEX, FACE_TEX);
      g.clip();
      g.translate(o.x, o.y);
      drawFace(g, expression);
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = true;
  tex.anisotropy = 4;
  atlasTexture = tex;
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

/**
 * The round body: a lathe of the circular profile (unit height and radius, standing on y = 0, a
 * sphere once scaled by bodyRadius = height / 2). Normals are the exact surface normals, straight
 * down and up at the poles, so the ends shade round with no point.
 */
export function roundBodyGeometry(): THREE.LatheGeometry {
  const g = new THREE.LatheGeometry(beanProfile(BODY_PROFILE_STEPS).map(([r, y]) => new THREE.Vector2(r, y)), BODY_RADIAL_SEGMENTS);
  const pos = g.getAttribute("position");
  const normal = g.getAttribute("normal");
  const n: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    bodyNormal(pos.getX(i), pos.getY(i), pos.getZ(i), n);
    normal.setXYZ(i, n[0], n[1], n[2]);
  }
  normal.needsUpdate = true;
  return g;
}
const BODY_GEOMETRY = roundBodyGeometry();

/** The curved face patch: a small piece of the unit sphere (centre +z), carried onto each body by faceMatrix. */
function faceGeometry(): THREE.BufferGeometry {
  const grid = facePatchGrid();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(grid.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(grid.positions.slice(), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(grid.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(grid.index, 1));
  g.computeBoundingSphere();
  return g;
}
const FACE_GEOMETRY = faceGeometry();

/**
 * Face material shader. Every face is one instance of one mesh: the vertex shader moves the patch uv into
 * the instance's atlas cell (`uvOffset`) and passes the body colour (`faceBody`, the same linear colour the
 * body instance has). The texture's alpha cuts the marks out, and each mark's albedo is held to a cap
 * (`uFaceCap`: 1 at night, 1.4 in Cozy) times the body's own albedo luminance, so lit by the same lights and
 * fogged and tone mapped like the body it is never brighter than the body at night and stays bright and
 * clear in Cozy.
 */
function faceShader(cap: { value: number }): (shader: THREE.WebGLProgramParametersWithUniforms) => void {
  return (shader) => {
    shader.uniforms.uFaceCap = cap;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 uvOffset;\nattribute vec3 faceBody;\nvarying vec3 vFaceBody;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = vMapUv * ${ATLAS_CELL_UV.toFixed(4)} + uvOffset;
#endif
  vFaceBody = faceBody;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uFaceCap;\nvarying vec3 vFaceBody;")
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
  vec4 faceTex = texture2D( map, vMapUv );
  vec3 faceRgb = faceTex.rgb / max( faceTex.a, 0.004 );
  float faceLuma = dot( faceRgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float faceBodyLuma = dot( vFaceBody, vec3( 0.2126, 0.7152, 0.0722 ) );
  faceRgb *= min( 1.0, uFaceCap * faceBodyLuma / max( faceLuma, 0.0001 ) );
  diffuseColor = vec4( faceRgb, diffuseColor.a * faceTex.a );
#endif`,
      );
  };
}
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

/** The body's colour for a citizen: its pastel, tinted red while Sick. The face material uses the same colour. */
export function citizenBodyColor(c: { seed: number; redTint: boolean }, out: THREE.Color): THREE.Color {
  const p = bodyColor(c.seed);
  out.setHSL(p.hue / 360, p.saturation / 100, p.lightness / 100);
  if (c.redTint) out.lerp(SICK_BODY, 0.6);
  return out;
}

/** `noHull` keeps the low tier's outline hulls off the faces. */
const FACE_USER_DATA = { noHull: true };
const m4 = new THREE.Matrix4();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const q4 = new THREE.Quaternion();
const qRoll = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const NO_ROTATION = new THREE.Quaternion();
const shape = newGaitShape();
const frame: BodyFrame = { x: 0, y: 0, z: 0, radius: 1, halfHeight: 1, heading: 0, roll: 0 };
const faceSpot = newFaceSpot();
const faceM: number[] = new Array<number>(16).fill(0);
/** Sideways turn of the face (radians) per unit of head turn or glance. */
const FACE_GLANCE = 0.07;
type Entry = { route: CitizenRoute; state: MotionState };

/**
 * Every citizen: a small pastel body (one InstancedMesh, per-instance colour, casting a tiny shadow),
 * a contact shadow blob (instanced) and its curved face patch. They stroll, huddle, limp home or gather
 * by the lantern according to the pure poses in walking.ts; all moved in one useFrame.
 */
export function Villagers({ view, fitDistance, reducedMotion, hovered, selected, onHover, onSelect }: VillagersProps) {
  const clock = useThree((st) => st.clock);
  const camera = useThree((st) => st.camera);
  const shadow = useMemo(shadowTexture, []);
  const blobMaterial = useMemo(() => new THREE.MeshBasicMaterial({ map: shadow, transparent: true, depthWrite: false }), [shadow]);
  const bodyMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.78, metalness: 0 }), []);
  useEffect(() => () => { blobMaterial.dispose(); bodyMaterial.dispose(); }, [blobMaterial, bodyMaterial]);
  const bodies = useRef<THREE.InstancedMesh>(null);
  const blobs = useRef<THREE.InstancedMesh>(null);
  const tip = useRef<THREE.Group>(null);
  // All faces: one InstancedMesh, one atlas texture, one lit material (task 23.20).
  const faceMesh = useRef<THREE.InstancedMesh>(null);
  const faceCap$ = useMemo(() => ({ value: faceCap(false) }), []);
  const faceAtlasMap = useMemo(faceAtlas, []);
  const faceMaterial = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
        color: "#ffffff",
        map: faceAtlasMap,
        roughness: 0.78,
        metalness: 0,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    m.onBeforeCompile = faceShader(faceCap$);
    m.customProgramCacheKey = () => "face-atlas-lit";
    return m;
  }, [faceAtlasMap, faceCap$]);
  // The patch geometry with the two per-instance attributes (atlas cell offset, body colour), sized to the citizens.
  const faceGeometry = useMemo(() => {
    const g = FACE_GEOMETRY.clone();
    g.setAttribute("uvOffset", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 2), 2));
    g.setAttribute("faceBody", new THREE.InstancedBufferAttribute(new Float32Array(view.citizens.length * 3), 3));
    return g;
  }, [view.citizens.length]);
  useEffect(() => () => faceGeometry.dispose(), [faceGeometry]);
  useEffect(() => () => faceMaterial.dispose(), [faceMaterial]);
  const layout = villagerLayout(villagerHeight(fitDistance));
  // Routes depend on layout only (walkNetworkKey), so a message that changes faces or tints keeps them.
  const networkKey = useMemo(() => walkNetworkKey(view), [view.citizens, view.districts]);
  const network = useMemo(() => walkNetworkCached(view), [networkKey]);
  const walls = useMemo(() => wallGrid(network.obstacles), [network]);
  const states = useRef(new Map<string, Entry>());
  /** The same entries in citizen order, and the crowding state (own clocks, offsets, shown positions). */
  const entries = useRef<Entry[]>([]);
  const crowd = useRef<Crowd | null>(null);
  const crowdIndex = useRef(new Map<string, number>());
  const lastMs = useRef<number | null>(null);
  const prevView = useRef<VillageViewModel | null>(null);
  const pose = useMemo(newPose, []);
  // Remembered poses: one crowding frame asks for the same time up to three times.
  const poseCache = useMemo(() => createPoseCache(view.citizens.length), [view.citizens.length]);
  const poseAt = useMemo<PoseAt>(
    () => (i, tMs, out) => {
      const e = entries.current[i];
      if (e) cachedCitizenPose(poseCache, i, e.route, e.state, tMs, out);
      else out.visible = false;
    },
    [poseCache],
  );
  const citizens = view.citizens;

  // Moods follow the view; transitions start from wherever the citizen stands now (on its own clock).
  useLayoutEffect(() => {
    const t = clock.elapsedTime * 1000;
    const oldCrowd = crowd.current;
    const ownMs = (path: string): number => {
      const i = crowdIndex.current.get(path);
      return oldCrowd && i !== undefined ? oldCrowd.clock[i]! : t;
    };
    const districts = new Map(view.districts.map((d) => [d.id, d]));
    const next = new Map<string, Entry>();
    for (const c of view.citizens) {
      const route = network.routes.get(c.path)!;
      const old = states.current.get(c.path);
      const sameRoute = old && old.route.door[0] === route.door[0] && old.route.door[1] === route.door[1];
      const prev = sameRoute ? old.state : INITIAL_MOTION;
      const mood = citizenMood(c, districts.get(c.districtId));
      next.set(c.path, { route, state: mood === prev.mood && sameRoute ? prev : nextMotionState(route, prev, mood, ownMs(c.path)) });
    }
    for (const id of detectFreed(prevView.current, view)) {
      for (const [path, plan] of districtGathering(network, view, id)) {
        const entry = next.get(path);
        if (entry && entry.state.mood === "stroll") entry.state = nextMotionState(entry.route, entry.state, "stroll", ownMs(path), plan);
      }
    }
    const fresh = createCrowd(view.citizens.map((c) => c.seed), t);
    view.citizens.forEach((c, j) => {
      const i = crowdIndex.current.get(c.path);
      if (oldCrowd && i !== undefined) copyCrowdEntry(oldCrowd, i, fresh, j);
      // A house that grew (a new house state) may now cover the spot: appear again from the own spot.
      if (fresh.visible[j] && !wallClear(walls, fresh.x[j]!, fresh.z[j]!)) fresh.visible[j] = 0;
    });
    crowd.current = fresh;
    crowdIndex.current = new Map(view.citizens.map((c, j) => [c.path, j]));
    entries.current = view.citizens.map((c) => next.get(c.path)!);
    states.current = next;
    prevView.current = view;
    positions.paths = view.citizens.map((c) => c.path);
    positions.x = new Float32Array(view.citizens.length);
    positions.z = new Float32Array(view.citizens.length);
    positions.visible = new Uint8Array(view.citizens.length);
  }, [view, network, walls, clock]);

  // Body colours: the pastel of the seed, tinted red while Sick.
  useLayoutEffect(() => {
    const mesh = bodies.current;
    if (!mesh) return;
    const color = new THREE.Color();
    citizens.forEach((c, i) => {
      mesh.setColorAt(i, citizenBodyColor(c, color));
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [citizens]);

  // Face attributes: the atlas cell of each expression and the body colour (the lit face is capped against it).
  useLayoutEffect(() => {
    const uv = faceGeometry.getAttribute("uvOffset") as THREE.InstancedBufferAttribute;
    const body = faceGeometry.getAttribute("faceBody") as THREE.InstancedBufferAttribute;
    fillUvOffsets(citizens.map((c) => c.expression), uv.array as Float32Array);
    const color = new THREE.Color();
    citizens.forEach((c, i) => {
      citizenBodyColor(c, color);
      body.setXYZ(i, color.r, color.g, color.b);
    });
    uv.needsUpdate = true;
    body.needsUpdate = true;
  }, [citizens, faceGeometry]);
  const night = view.ambience === "night";
  useLayoutEffect(() => {
    faceCap$.value = faceCap(night);
  }, [night, faceCap$]);
  // The raycaster must reach every face wherever the bodies walk, so the instanced bounds cover the whole scene.
  useLayoutEffect(() => {
    const m = faceMesh.current;
    if (!m) return;
    m.layers.set(FACE_LAYER);
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  }, [faceGeometry]);

  useFrame(() => {
    const body = bodies.current;
    const blob = blobs.current;
    if (!body || !blob) return;
    const t = clock.elapsedTime * 1000;
    const dtMs = lastMs.current === null ? 0 : clampFrameDelta(t - lastMs.current);
    lastMs.current = t;
    const cr = crowd.current;
    if (!cr || cr.n !== citizens.length) return;
    // Walking: one crowding pass (own clocks, step aside or wait, eased turns). Reduced motion: everyone
    // stands at the door, and appears there again from its own spot when motion comes back.
    if (reducedMotion) cr.visible.fill(0);
    else stepCrowd(cr, dtMs, layout.bodyRadius, walls, poseAt);
    const shown = selected ?? hovered;
    const faceM4 = faceMesh.current;
    const faceArr = faceM4 && faceM4.count === citizens.length ? (faceM4.instanceMatrix.array as Float32Array) : null;
    for (let i = 0; i < citizens.length; i++) {
      const c = citizens[i]!;
      const entry = entries.current[i];
      if (!entry) continue;
      if (reducedMotion) citizenPose(entry.route, entry.state, t, true, pose);
      else cachedCitizenPose(poseCache, i, entry.route, entry.state, cr.clock[i]!, pose);
      const px = reducedMotion ? pose.x : cr.x[i]!;
      const pz = reducedMotion ? pose.z : cr.z[i]!;
      const heading = reducedMotion ? pose.heading : cr.heading[i]!;
      const visible = pose.visible && (reducedMotion || cr.visible[i] === 1);
      gaitShape(pose.stride, reducedMotion ? 0 : pose.gait * cr.rate[i]!, pose.limp, reducedMotion, shape);
      const k = visible ? Math.max(pose.scale, HIDDEN_SCALE) : HIDDEN_SCALE;
      const lift = pose.hop + shape.bob;
      const y = pose.y + lift;
      // Yaw, then the small sideways roll of the step; squash and stretch keep the volume.
      q4.setFromAxisAngle(UP, heading).multiply(qRoll.setFromAxisAngle(FORWARD, shape.sway));
      const wide = layout.bodyRadius * k * shape.scaleXZ;
      const tall = layout.height * k * shape.scaleY;
      m4.compose(v3.set(px, y, pz), q4, s3.set(wide, tall, wide));
      body.setMatrixAt(i, m4);
      const b = layout.bodyRadius * 2.4 * k * (1 - Math.min(lift * 4, 0.5));
      m4.compose(v3.set(px, pose.y + 0.01, pz), NO_ROTATION, s3.set(b, 1, b));
      blob.setMatrixAt(i, m4);
      if (faceArr) {
        const o = i * 16;
        if (visible && pose.scale > 0.02) {
          // The face is a curved patch of the body surface, from the body centre toward the camera (tilted up
          // at most 35 degrees), at 1.01 times the body's current radius there (squash, stretch and roll included).
          const half = tall / 2;
          frame.x = px - Math.sin(shape.sway) * Math.cos(heading) * half;
          frame.y = y + Math.cos(shape.sway) * half;
          frame.z = pz + Math.sin(shape.sway) * Math.sin(heading) * half;
          frame.radius = wide;
          frame.halfHeight = half;
          frame.heading = heading;
          frame.roll = shape.sway;
          // Turning or glancing turns the face a little sideways, staying on the surface.
          const glance = (Math.sin(heading - Math.atan2(camera.position.x - px, camera.position.z - pz)) + pose.look) * FACE_GLANCE;
          faceMatrix(frame, camera.position, glance, faceSpot, faceM);
          for (let k = 0; k < 16; k++) faceArr[o + k] = faceM[k]!;
        } else {
          // Hidden: a tiny, invertible matrix at the body keeps raycasting well defined.
          faceArr.fill(0, o, o + 16);
          faceArr[o] = faceArr[o + 5] = faceArr[o + 10] = HIDDEN_SCALE;
          faceArr[o + 12] = px;
          faceArr[o + 13] = y;
          faceArr[o + 14] = pz;
          faceArr[o + 15] = 1;
        }
      }
      if (c.path === shown && tip.current) tip.current.position.set(px, y + layout.height * shape.scaleY + 0.25, pz);
      if (i < positions.x.length) {
        positions.x[i] = px;
        positions.z[i] = pz;
        positions.visible[i] = visible ? 1 : 0;
      }
    }
    body.instanceMatrix.needsUpdate = true;
    blob.instanceMatrix.needsUpdate = true;
    if (faceArr && faceM4) faceM4.instanceMatrix.needsUpdate = true;
  });

  const pick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (e.instanceId !== undefined && citizens[e.instanceId]) onHover(citizens[e.instanceId]!.path);
  };
  const shown = citizens.find((c) => c.path === (selected ?? hovered));
  if (citizens.length === 0) return null;
  return (
    <group name="villagers">
      <instancedMesh
        key={`b${citizens.length}`}
        name="citizen-bodies"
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
      <instancedMesh key={`s${citizens.length}`} name="citizen-shadow-blobs" ref={blobs} args={[BLOB_GEOMETRY, blobMaterial, citizens.length]} frustumCulled={false} raycast={() => null} />
      <instancedMesh
        key={`f${citizens.length}`}
        name="citizen-faces"
        ref={faceMesh}
        args={[faceGeometry, faceMaterial, citizens.length]}
        userData={FACE_USER_DATA}
        renderOrder={FACE_RENDER_ORDER}
        frustumCulled={false}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) onHover(citizens[e.instanceId]!.path);
        }}
        onPointerOut={() => onHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          if (e.instanceId !== undefined && citizens[e.instanceId]) onSelect(citizens[e.instanceId]!.path);
        }}
      />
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
