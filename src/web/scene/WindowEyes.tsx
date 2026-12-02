import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { WindowDescriptor } from "@core/cursed-scene";
import { citizenSeed } from "@core/hash";
import { tileHeight } from "@core/scenery";
import { EYE_CAP, eyeAt, eyePlan, newEyeLook, type EyeLook, type EyePlan } from "./eyes";
import { tileToWorld } from "./tiles";

/** The eyes sit in front of the window (the window plane is at z + 0.52, 0.62 up) and are about a third of its size. */
const EYE_QUAD = new THREE.PlaneGeometry(0.13, 0.06);
const EYE_Z = 0.53;
const EYE_Y = 0.62;

const VERTEX = /* glsl */ `
attribute vec3 eye;
varying vec3 vEye;
varying vec2 vUv;
void main() {
  vEye = eye;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}
`;
/** Two soft ellipses; `eye.y` (open 0..1) squashes them shut for a blink, `eye.z` picks pale yellow (0) or red (1). Colours stay above the bloom threshold a little. */
const FRAGMENT = /* glsl */ `
varying vec3 vEye;
varying vec2 vUv;
void main() {
  if (vEye.x <= 0.0) discard;
  float open = max(vEye.y, 0.06);
  vec2 q = vUv - vec2(0.5);
  float sx = abs(q.x) - 0.2;
  float d = length(vec2(sx / 0.13, q.y / (0.36 * open)));
  float a = 1.0 - smoothstep(0.35, 1.0, d);
  if (a <= 0.003) discard;
  vec3 col = mix(vec3(1.0, 0.88, 0.45), vec3(1.0, 0.2, 0.12), vEye.z);
  gl_FragColor = vec4(col * 1.7, a * vEye.x);
}
`;

/** The one material of every pair of eyes: additive, unlit, not fogged, no depth write (so the normal pass and the shadow pass leave it out). */
export function makeEyeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

/** Sick windows that get eyes: the first EYE_CAP by path, so the set is the same for the same view. */
export function eyeWindows(windows: readonly WindowDescriptor[]): WindowDescriptor[] {
  return windows.filter((w) => w.state === "sick").sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).slice(0, EYE_CAP);
}

interface EyeRig {
  plans: readonly EyePlan[];
  look: EyeLook;
  lit: boolean;
}
/** One frame of the eyes: writes the (alpha, open, hue) of every pair; true while any pair shows. Allocation-free. */
export function stepEyes(rig: EyeRig, attr: Float32Array, tMs: number, reduced: boolean): boolean {
  let any = false;
  for (let i = 0; i < rig.plans.length; i++) {
    const p = rig.plans[i]!;
    eyeAt(p, tMs, reduced, rig.look);
    attr[i * 3] = rig.look.alpha;
    attr[i * 3 + 1] = rig.look.open;
    attr[i * 3 + 2] = p.hue;
    if (rig.look.alpha > 0) any = true;
  }
  return any;
}

/** Pairs of glowing eyes that now and then look out of the dark window of a sick house, blink and go. One instanced draw. Cursed only (CursedAtmosphere). */
export function WindowEyes({ windows, reduced }: { windows: readonly WindowDescriptor[]; reduced: boolean }) {
  const list = useMemo(() => eyeWindows(windows), [windows]);
  const n = list.length;
  const rig = useMemo<EyeRig>(() => ({ plans: list.map((w) => eyePlan(citizenSeed(w.path))), look: newEyeLook(), lit: false }), [list]);
  const geometry = useMemo(() => {
    const g = EYE_QUAD.clone();
    g.setAttribute("eye", new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3), 3));
    return g;
  }, [n]);
  const material = useMemo(makeEyeMaterial, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  const mesh = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const matrix = new THREE.Matrix4();
    list.forEach((w, i) => {
      const [x, z] = tileToWorld(w.tile);
      m.setMatrixAt(i, matrix.makeTranslation(x, tileHeight(w.tile) + EYE_Y, z + EYE_Z));
    });
    m.instanceMatrix.needsUpdate = true;
    m.count = n;
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    m.visible = false;
  }, [list, n]);
  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    if (reduced) {
      m.visible = false;
      return;
    }
    const attr = geometry.getAttribute("eye") as THREE.InstancedBufferAttribute;
    const any = stepEyes(rig, attr.array as Float32Array, clock.elapsedTime * 1000, false);
    // Hidden (not drawn at all) while no pair shows; the attribute is uploaded only while something shows or just stopped.
    if (any || rig.lit) attr.needsUpdate = true;
    rig.lit = any;
    m.visible = any;
  });
  if (n === 0) return null;
  return <instancedMesh key={n} ref={mesh} name="window-eyes" args={[geometry, material, n]} frustumCulled={false} renderOrder={5} raycast={() => null} userData={{ noHull: true }} />;
}

