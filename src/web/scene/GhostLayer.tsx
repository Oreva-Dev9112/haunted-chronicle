import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { GHOST_CAP, ghosts, packGhosts } from "./ghostPool";

/** Opaque-looking pale blue-white; the shader scales it by the slot's alpha, so the colour itself stays below the bloom threshold. */
const GHOST_COLOR = new THREE.Color(0.66, 0.84, 1.0);

/**
 * A unit-tall ghost standing on y = 0: a round head (a dome of radius 0.4) over a straight body, open at the bottom.
 * The wavy hem is made in the vertex shader.
 */
export function ghostGeometry(): THREE.LatheGeometry {
  const r = 0.4;
  const centre = 0.6;
  const pts: THREE.Vector2[] = [new THREE.Vector2(r, 0), new THREE.Vector2(r, 0.2), new THREE.Vector2(r, centre)];
  const steps = 9;
  for (let i = 1; i <= steps; i++) {
    const a = ((i / steps) * Math.PI) / 2;
    pts.push(new THREE.Vector2(Math.cos(a) * r, centre + Math.sin(a) * r));
  }
  return new THREE.LatheGeometry(pts, 24);
}

const VERTEX = /* glsl */ `
attribute float gAlpha;
uniform float uTime;
uniform float uWave;
varying float vAlpha;
varying vec3 vLocal;
varying float vRim;
void main() {
  vec3 p = position;
  float phase = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;
  float ang = atan(p.x, p.z);
  float hem = 1.0 - smoothstep(0.0, 0.26, p.y);
  float wave = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 2.4 * uWave + phase);
  p.y += hem * 0.15 * (1.0 - wave);
  p.x += uWave * sin(uTime * 1.3 + phase) * 0.03 * p.y;
  vLocal = position;
  vAlpha = gAlpha;
  vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec3 toCam = normalize(cameraPosition - world.xyz);
  vRim = pow(1.0 - abs(dot(n, toCam)), 2.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;
const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying vec3 vLocal;
varying float vRim;
void main() {
  float face = step(0.0, vLocal.z);
  float eyes = (1.0 - smoothstep(0.045, 0.078, length(vec2(abs(vLocal.x) - 0.15, (vLocal.y - 0.66) * 0.8)))) * face;
  float mouth = (1.0 - smoothstep(0.03, 0.058, length(vec2(vLocal.x * 0.9, (vLocal.y - 0.46) * 1.5)))) * face;
  float body = 0.55 + 0.7 * vRim;
  float hem = 0.45 + 0.55 * smoothstep(0.0, 0.3, vLocal.y);
  float a = vAlpha * body * hem * (1.0 - 0.93 * clamp(eyes + mouth, 0.0, 1.0));
  gl_FragColor = vec4(uColor, a);
}
`;

/** The one material of every ghost: additive, soft, unlit, not fogged. Slots set their own opacity through the `gAlpha` instance attribute. */
export function makeGhostMaterial(timeU: { value: number }, waveU: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uWave: waveU, uColor: { value: GHOST_COLOR } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
    side: THREE.FrontSide,
  });
}

/** Draws every ghost of the pool (ghostPool.ts) as one instanced mesh. Hidden (and so not drawn) while no ghost shows. */
export function GhostLayer({ reducedMotion }: { reducedMotion: boolean }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const camera = useThree((s) => s.camera);
  const time$ = useMemo(() => ({ value: 0 }), []);
  const wave$ = useMemo(() => ({ value: reducedMotion ? 0 : 1 }), [reducedMotion]);
  const geometry = useMemo(() => {
    const g = ghostGeometry();
    g.setAttribute("gAlpha", new THREE.InstancedBufferAttribute(new Float32Array(GHOST_CAP), 1));
    return g;
  }, []);
  const material = useMemo(() => makeGhostMaterial(time$, wave$), [time$, wave$]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    m.count = 0;
    m.visible = false;
    // The raycaster never looks at ghosts; the bounds cover the whole scene so they are never culled.
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  }, [geometry]);
  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    time$.value = clock.elapsedTime;
    if (ghosts.live === 0) {
      if (m.visible) m.visible = false;
      return;
    }
    const alphaAttr = geometry.getAttribute("gAlpha") as THREE.InstancedBufferAttribute;
    const n = packGhosts(ghosts, camera.position.x, camera.position.z, m.instanceMatrix.array as Float32Array, alphaAttr.array as Float32Array);
    m.count = n;
    m.visible = n > 0;
    m.instanceMatrix.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  });
  return <instancedMesh name="ghosts" ref={mesh} args={[geometry, material, GHOST_CAP]} frustumCulled={false} renderOrder={6} userData={{ noHull: true }} raycast={() => null} />;
}
