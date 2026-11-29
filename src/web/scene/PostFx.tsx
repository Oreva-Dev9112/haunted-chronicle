import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, Bloom, SSAO, TiltShift2, Vignette } from "@react-three/postprocessing";
import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import { FACE_LAYER } from "./Citizen";
import { qualityFlags, type QualityTier } from "../state/quality";
import { useReducedMotion } from "../state/reducedMotion";
import type { Ambience } from "@core/view";
import { grainAmountFor } from "./sceneMath";

/** Bloom never goes above this intensity or below this threshold, so nothing can flash. */
export const MAX_BLOOM_INTENSITY = 0.6;
export const MIN_BLOOM_THRESHOLD = 0.85;

/** Clamp a requested bloom intensity into the safe range. */
export function cappedBloom(requested: number): number {
  if (!Number.isFinite(requested)) return 0;
  return Math.min(MAX_BLOOM_INTENSITY, Math.max(0, requested));
}

const GRAIN_FRAG = /* glsl */ `
uniform float uSeed;
uniform float uAmount;
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float n = hash(uv * 1024.0 + uSeed) - 0.5;
  outputColor = vec4(inputColor.rgb + n * uAmount, inputColor.a);
}`;

/** Film grain. With `animated` false the pattern is fixed (reduced motion). */
export class GrainEffect extends Effect {
  animated = true;
  private tick = 0;
  constructor(amount = 0.06) {
    super("GrainEffect", GRAIN_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uSeed", new THREE.Uniform(0)],
        ["uAmount", new THREE.Uniform(amount)],
      ]),
    });
  }
  get amount(): number {
    return this.uniforms.get("uAmount")!.value as number;
  }
  set amount(v: number) {
    this.uniforms.get("uAmount")!.value = v;
  }
  override update(_r: THREE.WebGLRenderer, _i: THREE.WebGLRenderTarget, deltaTime: number): void {
    if (!this.animated) return;
    this.tick += deltaTime;
    this.uniforms.get("uSeed")!.value = Math.floor(this.tick * 12) * 7.13;
  }
}

const INK_FRAG = /* glsl */ `
uniform vec2 uTexel;
uniform float uThreshold;
float lin(vec2 uv) { return readDepth(uv); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float c = lin(uv);
  float e = abs(c - lin(uv + vec2(uTexel.x, 0.0))) + abs(c - lin(uv - vec2(uTexel.x, 0.0)))
          + abs(c - lin(uv + vec2(0.0, uTexel.y))) + abs(c - lin(uv - vec2(0.0, uTexel.y)));
  float edge = smoothstep(uThreshold, uThreshold * 2.0, e);
  outputColor = vec4(mix(inputColor.rgb, vec3(0.04, 0.03, 0.06), edge * 0.85), inputColor.a);
}`;

/** Depth-edge ink outline drawn in the composer. */
export class InkOutlineEffect extends Effect {
  constructor(threshold = 0.004) {
    super("InkOutlineEffect", INK_FRAG, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uTexel", new THREE.Uniform(new THREE.Vector2(1 / 1024, 1 / 768))],
        ["uThreshold", new THREE.Uniform(threshold)],
      ]),
    });
  }
  override setSize(width: number, height: number): void {
    (this.uniforms.get("uTexel")!.value as THREE.Vector2).set(1 / Math.max(1, width), 1 / Math.max(1, height));
  }
}

const HULL_TAG = "__inkHull";

/** Inverted-hull outline for the `low` tier: a back-face copy of every InstancedMesh, pushed out along normals. */
export function HullOutline({ thickness = 0.03 }: { thickness?: number }) {
  const scene = useThree((s) => s.scene);
  const material = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({ color: 0x0a0810, side: THREE.BackSide });
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\n transformed += normalize(normal) * ${thickness.toFixed(4)};`,
      );
    };
    return m;
  }, [thickness]);

  const sync = useMemo(
    () => () => {
      scene.traverse((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh || mesh.userData[HULL_TAG]) return;
        let hull = mesh.children.find((c) => c.userData[HULL_TAG]) as THREE.InstancedMesh | undefined;
        if (!hull || hull.instanceMatrix !== mesh.instanceMatrix) {
          if (hull) mesh.remove(hull);
          hull = new THREE.InstancedMesh(mesh.geometry, material, mesh.instanceMatrix.count);
          hull.instanceMatrix = mesh.instanceMatrix;
          hull.userData[HULL_TAG] = true;
          hull.raycast = () => {};
          hull.frustumCulled = false;
          mesh.add(hull);
        }
        hull.count = mesh.count;
      });
    },
    [scene, material],
  );

  useEffect(() => {
    sync();
    return () => {
      const hulls: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if (o.userData[HULL_TAG]) hulls.push(o);
      });
      for (const h of hulls) h.removeFromParent();
      material.dispose();
    };
  }, [scene, material, sync]);

  // Instanced meshes are recreated when counts change, so look for new ones twice a second.
  const lastSlot = useRef(-1);
  useFrame(({ clock }) => {
    const slot = Math.floor(clock.elapsedTime * 2);
    if (lastSlot.current !== slot) {
      lastSlot.current = slot;
      sync();
    }
  });
  return null;
}

/**
 * Draws the face layer after everything else, straight to the screen, so the ink outline, SSAO,
 * grain and tone mapping never touch faces. Occlusion: the main scene is first drawn depth-only
 * (no colour) into the screen depth buffer, so houses still hide faces behind them.
 * Without a composer (low and off) this also draws the main scene, because any useFrame with a
 * priority above 0 turns off React Three Fiber's own render.
 */
export function FaceOverlay({ composer }: { composer: boolean }) {
  const depthOnly = useMemo(() => new THREE.MeshBasicMaterial({ colorWrite: false }), []);
  const raycaster = useThree((s) => s.raycaster);
  useEffect(() => {
    raycaster.layers.enable(FACE_LAYER);
    return () => {
      raycaster.layers.disable(FACE_LAYER);
    };
  }, [raycaster]);
  useEffect(() => () => depthOnly.dispose(), [depthOnly]);

  useFrame(({ gl, scene, camera }) => {
    const mask = camera.layers.mask;
    const autoClear = gl.autoClear;
    const shadowAuto = gl.shadowMap.autoUpdate;
    const background = scene.background;
    try {
      if (!composer) {
        camera.layers.set(0);
        gl.render(scene, camera);
      }
      gl.autoClear = false;
      gl.shadowMap.autoUpdate = false;
      scene.background = null;
      // Depth of everything that is not a face.
      camera.layers.set(0);
      scene.overrideMaterial = depthOnly;
      gl.clearDepth();
      gl.render(scene, camera);
      scene.overrideMaterial = null;
      // Faces on top, depth-tested against that.
      camera.layers.set(FACE_LAYER);
      gl.render(scene, camera);
    } finally {
      scene.overrideMaterial = null;
      scene.background = background;
      camera.layers.mask = mask;
      gl.autoClear = autoClear;
      gl.shadowMap.autoUpdate = shadowAuto;
    }
  }, 2);
  return null;
}

export interface PostFxProps {
  tier: QualityTier;
  /** Day or night; sets the grain strength (much lighter at night). */
  ambience?: Ambience;
  /** Requested bloom intensity. Always capped. */
  bloomIntensity?: number;
}

/**
 * Postprocessing for the Village. Effects follow `qualityFlags(tier)`.
 * `low` uses the hull outline and no composer; `off` renders plain.
 */
export function PostFx({ tier, ambience = "day", bloomIntensity = 0.5 }: PostFxProps) {
  const flags = qualityFlags(tier);
  const reduced = useReducedMotion();
  const grain = useMemo(() => new GrainEffect(), []);
  const ink = useMemo(() => new InkOutlineEffect(), []);
  useEffect(() => {
    grain.animated = !reduced;
  }, [grain, reduced]);
  useEffect(() => {
    grain.amount = grainAmountFor(ambience);
  }, [grain, ambience]);
  useEffect(
    () => () => {
      grain.dispose();
      ink.dispose();
    },
    [grain, ink],
  );

  if (flags.outline === "hull")
    return (
      <>
        <HullOutline />
        <FaceOverlay composer={false} />
      </>
    );
  if (flags.outline === "none") return <FaceOverlay composer={false} />;

  // Children of EffectComposer must be elements, so effects are listed conditionally.
  return (
    <>
    <FaceOverlay composer />
    <EffectComposer multisampling={0} enableNormalPass={flags.ssao}>
      {flags.ssao ? <SSAO samples={16} radius={0.08} intensity={12} luminanceInfluence={0.6} /> : <></>}
      {flags.outline === "post" ? <primitive object={ink} /> : <></>}
      {flags.bloom ? (
        <Bloom intensity={cappedBloom(bloomIntensity)} luminanceThreshold={MIN_BLOOM_THRESHOLD} luminanceSmoothing={0.2} mipmapBlur />
      ) : (
        <></>
      )}
      {flags.tiltShift ? <TiltShift2 blur={0.25} /> : <></>}
      {flags.vignette ? <Vignette eskil={false} offset={0.25} darkness={0.6} /> : <></>}
      {flags.grain ? <primitive object={grain} /> : <></>}
    </EffectComposer>
    </>
  );
}
