import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_MODEL } from "@core/kit";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { useKit } from "./kit";
import { islandRadiusOf, orbKeepOutRadius, REFERENCE_FOV } from "./camera";
import { getVillagerPositions } from "./Citizen";
import { detectHeals } from "./transitions";
import {
  BEAM_FOCUS,
  BEAM_HEAL,
  BEAM_NONE,
  BEAM_STARE,
  BEAM_TOMB,
  BEAM_ZAP,
  ACT_PERCH,
  ACT_ROAM,
  ORB_SEED,
  buildOrbCtx,
  newOrbOut,
  newOrbState,
  orbStep,
  sleepOrb,
  type BeamKind,
  type OrbCtx,
} from "./orbDirector";
import { MAX_FRAME_DELTA_MS } from "../state/visibility";
import { turnToward } from "./walking";
import { orbCommands, queuePush, resetOrbCommands } from "../state/orbCommands";
import { getOrbWatch, resetOrbWatch, setOrbPosition, setOrbSubject } from "../state/orbWatch";
import type { QualityTier } from "../state/quality";
import { readStatsAllowed } from "../state/stats";

declare global {
  interface Window {
    /** Localhost-only measuring aid (like `__hcStats`): what the orb is doing now. Absent in the demo build. */
    __hcOrb?: { act: number; beam: number; amount: number; x: number; y: number; z: number; tx: number; ty: number; tz: number; starePath: string };
  }
}
import { CASTLE_HEIGHT_FALLBACK, ORB_BOB, ORB_RADIUS, ORB_RING_RADIUS, ORB_RING_TUBE, orbHeightFor } from "./sceneMath";
import { ringColors } from "../state/dawn";
import { getDawn } from "../state/dawnStore";
import { getPlayingVoice } from "../state/voice";

/** Orb height when the kit is not loaded: two castle heights of the measured castle model. */
export const ORB_HEIGHT = orbHeightFor(CASTLE_HEIGHT_FALLBACK);
export { ORB_RADIUS };

/** Orb base height: two castle heights up, measured from the kit's castle model (not guessed). */
export function orbBaseHeight(kit: ReturnType<typeof useKit>): number {
  if (!kit || kit === "failed") return ORB_HEIGHT;
  let top = 0;
  for (const p of kit.parts(CASTLE_MODEL)) {
    p.geometry.computeBoundingBox();
    top = Math.max(top, p.geometry.boundingBox?.max.y ?? 0);
  }
  return orbHeightFor(top);
}

/** Eye scale-y at time t (seconds). Constant 1 under reduced motion; otherwise a short blink every ~4s. */
export function eyeOpenness(t: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  const phase = t % 4;
  return phase > 3.85 ? 0.08 : 1;
}

/** Ring emissive intensity at time t. Constant under reduced motion; otherwise pulses. */
export function ringIntensity(t: number, reducedMotion: boolean, speaking = false): number {
  if (reducedMotion) return 1.4;
  // While a voice line plays the red ring flares: brighter and pulsing faster.
  if (speaking) return 3.6 + Math.sin(t * 9) * 1.2;
  return 1.4 + Math.sin(t * 2.4) * 0.8;
}

// ---- The beam ----------------------------------------------------------------------------------------------------
/** Look of each beam kind: colour, width at the orb end and at the target (world units), peak opacity. */
export interface BeamLook {
  color: string;
  top: number;
  bottom: number;
  opacity: number;
}
export const BEAM_LOOKS: Readonly<Record<BeamKind, BeamLook>> = {
  [BEAM_NONE]: { color: "#000000", top: 0, bottom: 0, opacity: 0 },
  // A narrow pale blue-white line.
  [BEAM_STARE]: { color: "#cfe4ff", top: 0.045, bottom: 0.11, opacity: 0.7 },
  // A short red crackle, a little wider at the house.
  [BEAM_ZAP]: { color: "#ff2b1c", top: 0.07, bottom: 0.2, opacity: 1 },
  // Warm gold, gentle and wide at the Citizen.
  [BEAM_HEAL]: { color: "#ffd479", top: 0.06, bottom: 0.3, opacity: 0.65 },
  // The MCP spotlight: a wide soft pale cone.
  [BEAM_FOCUS]: { color: "#dce8ff", top: 0.22, bottom: 1.15, opacity: 0.5 },
  // Very faint over a new Tombstone.
  [BEAM_TOMB]: { color: "#b9c6ff", top: 0.04, bottom: 0.09, opacity: 0.8 },
};

const BEAM_VERTEX = /* glsl */ `
uniform float uTop;
uniform float uBottom;
uniform float uTime;
uniform float uCrackle;
varying vec3 vN;
varying vec3 vV;
varying float vY;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  float y = position.y;
  float tick = floor(uTime * 28.0);
  float w = mix(uTop, uBottom, y) * (1.0 + uCrackle * (hash(vec2(y * 5.0, tick)) - 0.5) * 0.9);
  vec3 p = vec3(position.x * w, y, position.z * w);
  // Crackle: sideways kinks at every ring of the cylinder, new ones about 28 times a second, none at the two ends.
  vec2 kink = vec2(hash(vec2(y * 13.0, tick)), hash(vec2(y * 7.0 + 3.0, tick))) - 0.5;
  p.xz += kink * uCrackle * 0.55 * sin(3.14159 * y);
  vN = normalize(normalMatrix * vec3(normal.x, 0.0, normal.z));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vV = normalize(-mv.xyz);
  vY = y;
  gl_Position = projectionMatrix * mv;
}
`;
const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
uniform float uCrackle;
varying vec3 vN;
varying vec3 vV;
varying float vY;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  // Soft edges: strongest where the surface faces the viewer, fading to the silhouette.
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.4);
  float along = smoothstep(0.0, 0.06, vY) * (1.0 - 0.3 * vY);
  float flick = 1.0 - uCrackle * 0.55 * hash(vec2(floor(uTime * 35.0), 1.0));
  gl_FragColor = vec4(uColor * (1.0 + uCrackle * 0.6), uOpacity * edge * along * flick);
}
`;

/** One beam mesh for every kind (stare, zap, heal, focus, Tombstone): a unit open cylinder along +y, reshaped by uniforms. */
function makeBeamMaterial(): { material: THREE.ShaderMaterial; u: Record<string, THREE.IUniform> } {
  const u = {
    uColor: { value: new THREE.Color("#ffffff") },
    uOpacity: { value: 0 },
    uTop: { value: 0.05 },
    uBottom: { value: 0.1 },
    uTime: { value: 0 },
    uCrackle: { value: 0 },
  };
  // Additive, transparent, no depth write and no shadow: the shadow and normal passes both leave it out (PostFx.skipsNormalPass).
  const material = new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  return { material, u };
}
const BEAM_GEOMETRY = new THREE.CylinderGeometry(1, 1, 1, 12, 10, true).translate(0, 0.5, 0);
const UP = new THREE.Vector3(0, 1, 0);
const beamDir = new THREE.Vector3();
const beamPos = new THREE.Vector3();
const beamScale = new THREE.Vector3(1, 1, 1);
const beamQuat = new THREE.Quaternion();
/** Puts the beam mesh from (ax, ay, az) to (bx, by, bz). Module scratch objects, nothing allocated. */
export function placeBeam(mesh: THREE.Mesh, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
  beamDir.set(bx - ax, by - ay, bz - az);
  const len = beamDir.length();
  if (len < 1e-4) {
    beamDir.set(0, -1, 0);
    beamScale.set(1, 1e-3, 1);
  } else {
    beamDir.multiplyScalar(1 / len);
    beamScale.set(1, len, 1);
  }
  beamQuat.setFromUnitVectors(UP, beamDir);
  beamPos.set(ax, ay, az);
  mesh.matrix.compose(beamPos, beamQuat, beamScale);
  mesh.matrixWorldNeedsUpdate = true;
}

/** The orb's per-frame working set: director state and output, the live scene objects, and what to turn toward. */
export interface OrbRig {
  state: ReturnType<typeof newOrbState>;
  out: ReturnType<typeof newOrbOut>;
  ctx: OrbCtx;
  group: THREE.Group | null;
  beam: THREE.Mesh | null;
  u: Record<string, THREE.IUniform> | null;
  heading: number;
  lastX: number;
  lastZ: number;
  /** Frames since the beam mesh mounted: it is drawn once, invisible, so its program compiles under the loading overlay. */
  warm: number;
  keepR: number;
}
export const newOrbRig = (ctx: OrbCtx): OrbRig => ({ state: newOrbState(), out: newOrbOut(), ctx, group: null, beam: null, u: null, heading: 0, lastX: 0, lastZ: 0, warm: 0, keepR: orbKeepOutRadius(REFERENCE_FOV) });

/** One frame of the orb: step the director, move the group, aim the beam, publish the position for citizens and the camera guard. */
export function driveOrb(rig: OrbRig, nowMs: number, dtSec: number, camX: number, camY: number, camZ: number, wallMs: number, reduced: boolean): void {
  const ctx = rig.ctx;
  const v = getVillagerPositions();
  if (v.x.length === ctx.n) {
    ctx.villX = v.x;
    ctx.villZ = v.z;
    ctx.villVisible = v.visible;
  }
  ctx.camValid = true;
  ctx.camX = camX;
  ctx.camY = camY;
  ctx.camZ = camZ;
  ctx.keepR = rig.keepR;
  ctx.wallMs = wallMs;
  const out = orbStep(rig.state, orbCommands, nowMs, ctx, rig.out);
  setOrbPosition(out.x, out.y, out.z);
  setOrbSubject(out.act, out.tx, out.ty, out.tz);
  const bob = reduced ? 0 : Math.sin((nowMs / 1000) * 0.8) * ORB_BOB;
  const g = rig.group;
  if (g) {
    g.position.set(out.x, out.y + bob, out.z);
    // The eyes look at what the orb is doing, or ahead along its path.
    let want = rig.heading;
    if (out.act !== ACT_ROAM && out.act !== ACT_PERCH) want = Math.atan2(out.tx - out.x, out.tz - out.z);
    else if (out.act === ACT_PERCH) want = 0;
    else if (Math.abs(out.x - rig.lastX) + Math.abs(out.z - rig.lastZ) > 1e-4) want = Math.atan2(out.x - rig.lastX, out.z - rig.lastZ);
    rig.heading = turnToward(rig.heading, want, Math.min(dtSec, MAX_FRAME_DELTA_MS / 1000), 2.5);
    g.rotation.y = rig.heading;
  }
  rig.lastX = out.x;
  rig.lastZ = out.z;
  const mesh = rig.beam;
  const u = rig.u;
  if (!mesh || !u) return;
  if (out.beam !== BEAM_NONE) {
    const look = BEAM_LOOKS[out.beam];
    (u.uColor!.value as THREE.Color).set(look.color);
    u.uTop!.value = look.top;
    u.uBottom!.value = look.bottom;
    u.uOpacity!.value = look.opacity * out.amount;
    u.uCrackle!.value = out.crackle ? 1 : 0;
    u.uTime!.value = nowMs / 1000;
    placeBeam(mesh, out.x, out.y + bob, out.z, out.tx, out.ty, out.tz);
    mesh.visible = true;
  } else if (rig.warm < 4) {
    // Drawn once at no opacity so the program compiles with the rest of the scene.
    rig.warm++;
    u.uOpacity!.value = 0;
    placeBeam(mesh, out.x, out.y, out.z, out.x, out.y - 1, out.z);
    mesh.visible = true;
  } else mesh.visible = false;
}

/** The orb is not shown (Cozy view): back at the perch with nothing queued, so the keep-out and the Villagers see the old state. */
export function parkOrb(rig: OrbRig): void {
  sleepOrb(rig.state);
  resetOrbWatch();
  resetOrbCommands(orbCommands);
  if (rig.beam) rig.beam.visible = false;
}

/** Dark orb with a red ring (gold once finished) and blinking eyes; rendered only when the view's `chronicler` flag is set. In the Cursed view it roams, stares, zaps, heals and spotlights (see orbDirector.ts). */
export function ChroniclerOrb({ view, reducedMotion, quality = "high" }: { view: VillageViewModel; reducedMotion?: boolean; quality?: QualityTier }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const beams = quality === "high" || quality === "medium";
  const kit = useKit();
  const baseHeight = useMemo(() => orbBaseHeight(kit), [kit]);
  const group = useRef<THREE.Group>(null);
  const eyeL = useRef<THREE.Mesh>(null);
  const eyeR = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.MeshStandardMaterial>(null);
  const beamMesh = useRef<THREE.Mesh>(null);
  const shown = view.chronicler;
  const radius = useMemo(() => islandRadiusOf(view), [view.citizens, view.tombstones]);
  const ctx = useMemo(
    () => buildOrbCtx({ citizens: view.citizens, tombstones: view.tombstones, radius }, ORB_SEED, reduced, beams, view.finished),
    [view.citizens, view.tombstones, radius, reduced, beams, view.finished],
  );
  const rig = useRef<OrbRig | null>(null);
  if (!rig.current) rig.current = newOrbRig(ctx);
  rig.current.ctx = ctx;
  const beam = useMemo(makeBeamMaterial, []);
  useEffect(() => () => beam.material.dispose(), [beam]);

  // Healed Citizens and new Tombstones (Cursed to Cursed only) are queued for the orb to visit; newly sick houses are
  // queued by StormFx, which also lands their lightning.
  const prev = useRef<VillageViewModel | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = view;
    if (!shown || !before || before.mode !== "cursed" || view.mode !== "cursed" || view.finished) return;
    for (const path of detectHeals(before, view)) queuePush(orbCommands.heal, path);
    const old = new Set(before.tombstones.map((t) => t.path));
    for (const t of view.tombstones) if (!old.has(t.path)) queuePush(orbCommands.tomb, t.path);
  }, [view, shown]);

  useEffect(() => {
    const r = rig.current;
    const allowed = readStatsAllowed();
    if (allowed && r) {
      Object.defineProperty(window, "__hcOrb", {
        configurable: true,
        get: () => ({ act: r.out.act, beam: r.out.beam, amount: r.out.amount, x: r.out.x, y: r.out.y, z: r.out.z, tx: r.out.tx, ty: r.out.ty, tz: r.out.tz, starePath: getOrbWatch().starePath }),
      });
    }
    return () => {
      if (allowed) delete window.__hcOrb;
      if (r) parkOrb(r);
    };
  }, []);

  useFrame(({ clock, camera }, dt) => {
    const r = rig.current;
    if (!r) return;
    const t = clock.getElapsedTime();
    r.group = group.current;
    r.beam = beamMesh.current;
    r.u = beam.u;
    r.keepR = orbKeepOutRadius((camera as THREE.PerspectiveCamera).fov ?? REFERENCE_FOV);
    if (shown) driveOrb(r, t * 1000, dt, camera.position.x, camera.position.y, camera.position.z, performance.now(), reduced);
    else parkOrb(r);
    const open = eyeOpenness(t, reduced);
    if (eyeL.current) eyeL.current.scale.y = open;
    if (eyeR.current) eyeR.current.scale.y = open;
    if (ring.current) {
      ring.current.emissiveIntensity = ringIntensity(t, reduced, getPlayingVoice() !== null);
      // The ring turns from red to gold at the finish.
      const c = ringColors(getDawn());
      ring.current.color.set(c.color);
      ring.current.emissive.set(c.emissive);
    }
  });

  if (!shown) return null;
  const at = getOrbWatch();
  return (
    <>
      <group ref={group} position={[at.x, at.y || baseHeight, at.z]} name="chronicler-orb">
        <mesh>
          <sphereGeometry args={[ORB_RADIUS, 24, 18]} />
          <meshStandardMaterial color="#120a18" roughness={0.35} metalness={0.4} />
        </mesh>
        <mesh rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[ORB_RING_RADIUS, ORB_RING_TUBE, 12, 48]} />
          <meshStandardMaterial ref={ring} color="#4a0a0a" emissive="#ff2a2a" emissiveIntensity={1.4} />
        </mesh>
        <mesh ref={eyeL} position={[-0.18, 0.08, ORB_RADIUS * 0.9]}>
          <sphereGeometry args={[0.08, 10, 8]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
        <mesh ref={eyeR} position={[0.18, 0.08, ORB_RADIUS * 0.9]}>
          <sphereGeometry args={[0.08, 10, 8]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      </group>
      {/* The beam: one reused mesh, no shadow, matrix set by placeBeam (so no auto update and no culling). */}
      <mesh ref={beamMesh} name="orb-beam" geometry={BEAM_GEOMETRY} material={beam.material} matrixAutoUpdate={false} frustumCulled={false} visible={false} renderOrder={5} />
    </>
  );
}
