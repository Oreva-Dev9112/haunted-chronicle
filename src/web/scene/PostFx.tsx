import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, Bloom, SSAO, TiltShiftEffect, Vignette } from "@react-three/postprocessing";
import { BlendFunction, Effect, EffectAttribute, NormalPass, Pass, type EffectComposer as EffectComposerImpl } from "postprocessing";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { FACE_LAYER } from "./Citizen";
import { RENDER_CLASS_COUNT, renderClassOf } from "./renderClasses";
import { effectiveFlags, type DegradeLevel, type QualityTier } from "../state/quality";
import { useReducedMotion } from "../state/reducedMotion";
import type { Ambience } from "@core/view";
import { GRAIN_BRIGHT_FLOOR, GRAIN_DAY, GRAIN_LUMA_HIGH, GRAIN_LUMA_LOW, TILT_BLUR_WIDE, TILT_FEATHER, TILT_FOCUS_AREA, grainAmountFor, tiltShiftBlurFor } from "./sceneMath";

/**
 * SSAO is computed at this share of the canvas size and scaled back up with depth-aware upsampling. At full size it
 * cost about 7 of 18 ms of GPU time per frame at 1536x1152 (Intel UHD 630); AO is a soft, low-frequency effect, so half
 * the width and height looks the same at the sizes the village is viewed at.
 */
export const SSAO_RESOLUTION_SCALE = 0.5;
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
  // Luminance mask (mirrors grainMask in sceneMath.ts): full grain on the land, a fifth on the bright sky.
  float luma = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float mask = 1.0 - ${(1 - GRAIN_BRIGHT_FLOOR).toFixed(4)} * smoothstep(${GRAIN_LUMA_LOW.toFixed(4)}, ${GRAIN_LUMA_HIGH.toFixed(4)}, luma);
  outputColor = vec4(inputColor.rgb + n * uAmount * mask, inputColor.a);
}`;

/** Film grain. With `animated` false the pattern is fixed (reduced motion). */
export class GrainEffect extends Effect {
  animated = true;
  private tick = 0;
  constructor(amount = GRAIN_DAY) {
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
        // Effects that write no depth (fog, rain, splashes, glow discs, windows ...) get no hull: it would only add draws.
        if (!mesh.isInstancedMesh || mesh.userData[HULL_TAG] || mesh.userData.noHull || skipsNormalPass(mesh.material)) return;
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

const DEPTH_COPY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;
const DEPTH_COPY_FRAG = /* glsl */ `
uniform sampler2D tDepth;
varying vec2 vUv;
void main() {
  gl_FragDepth = texture2D(tDepth, vUv).r;
  gl_FragColor = vec4(0.0);
}`;

/**
 * Composer pass that draws the face layer. It sits after SSAO and the ink outline and before bloom,
 * tilt-shift, vignette and grain, so faces are never hatched or outlined but are blurred and graded
 * with the rest of the scene. Faces are lit by the scene lights (put on the face layer by FaceLayers)
 * and take the scene fog and tone mapping like the body.
 *
 * Occlusion (houses, other bodies and faces in front): the main render's depth (the composer's depth texture, which never contains faces) is
 * first written into the current buffer's depth with a full-screen triangle, then faces are drawn
 * with depthTest on and depthWrite off. Colour is drawn into the input buffer in place (no swap).
 */
export class FacePass extends Pass {
  private readonly copy: THREE.ShaderMaterial;
  constructor(
    private faceScene: THREE.Scene,
    private faceCamera: THREE.Camera,
  ) {
    super("FacePass");
    this.needsSwap = false;
    this.needsDepthTexture = true;
    this.copy = new THREE.ShaderMaterial({
      uniforms: { tDepth: new THREE.Uniform(null) },
      vertexShader: DEPTH_COPY_VERT,
      fragmentShader: DEPTH_COPY_FRAG,
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      colorWrite: false,
    });
    this.fullscreenMaterial = this.copy;
  }
  override set mainScene(scene: THREE.Scene) {
    this.faceScene = scene;
  }
  override set mainCamera(camera: THREE.Camera) {
    this.faceCamera = camera;
  }
  override setDepthTexture(depthTexture: THREE.Texture | null): void {
    this.copy.uniforms.tDepth!.value = depthTexture;
  }
  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget | null): void {
    const scene = this.faceScene;
    const camera = this.faceCamera;
    if (!this.copy.uniforms.tDepth!.value) return;
    const mask = camera.layers.mask;
    const autoClear = renderer.autoClear;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    const background = scene.background;
    try {
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
      // Main-scene depth into this buffer (the ping-pong buffer's own depth is stale).
      renderer.render(this.scene, this.camera);
      scene.background = null;
      camera.layers.set(FACE_LAYER);
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      camera.layers.mask = mask;
      renderer.autoClear = autoClear;
      renderer.shadowMap.autoUpdate = shadowAuto;
    }
  }
  override dispose(): void {
    this.copy.dispose();
    super.dispose();
  }
}

/**
 * Who sees the face layer. The raycaster always does (hover and select). The camera does only
 * without the composer (low and off tiers, where R3F renders the scene directly); with the
 * composer, FacePass draws faces and the main render, normal pass and depth texture leave them out.
 */
export function FaceLayers({ composer }: { composer: boolean }) {
  const camera = useThree((s) => s.camera);
  const raycaster = useThree((s) => s.raycaster);
  useEffect(() => {
    raycaster.layers.enable(FACE_LAYER);
    return () => raycaster.layers.disable(FACE_LAYER);
  }, [raycaster]);
  useEffect(() => {
    if (composer) camera.layers.disable(FACE_LAYER);
    else camera.layers.enable(FACE_LAYER);
    return () => camera.layers.disable(FACE_LAYER);
  }, [camera, composer]);
  // Faces are lit like the body: the face pass sees only the face layer, and a camera skips lights
  // that are not on its layers, so every scene light is also put on the face layer (it stays on layer 0).
  const scene = useThree((s) => s.scene);
  const lastSlot = useRef(-1);
  const sync = useMemo(
    () => () => {
      scene.traverse((o) => {
        if ((o as THREE.Light).isLight && !o.layers.isEnabled(FACE_LAYER)) o.layers.enable(FACE_LAYER);
      });
    },
    [scene],
  );
  useEffect(() => sync(), [sync]);
  useFrame(({ clock }) => {
    const slot = Math.floor(clock.elapsedTime * 5);
    if (lastSlot.current !== slot) {
      lastSlot.current = slot;
      sync();
    }
  });
  return null;
}

/**
 * SSAO reads the normal pass, which draws the scene again with one normal material. Anything that does not
 * write depth (fog puffs, rain, splashes, clouds, glow discs, wisps, windows: transparent with depthWrite off)
 * adds nothing to the normals (it lies over surfaces the pass already drew), so those draw calls are skipped.
 * Pure test of the rule.
 */
export function skipsNormalPass(material: { transparent?: boolean; depthWrite?: boolean } | readonly { transparent?: boolean; depthWrite?: boolean }[] | undefined | null): boolean {
  if (!material) return false;
  if (Array.isArray(material)) return material.length > 0 && material.every((m) => m.transparent === true && m.depthWrite === false);
  const m = material as { transparent?: boolean; depthWrite?: boolean };
  return m.transparent === true && m.depthWrite === false;
}

/**
 * Wraps the composer's NormalPass so it leaves out objects that `skipsNormalPass`. The list is rebuilt
 * twice a second (new objects appear when the view changes); each frame only flips `visible` and restores it.
 */
export function NormalPassTrim({ composer }: { composer: EffectComposerImpl | null }) {
  const scene = useThree((s) => s.scene);
  const skip = useMemo<THREE.Object3D[]>(() => [], []);
  const hidden = useMemo<THREE.Object3D[]>(() => [], []);
  // The meshes of each render class (plain, instanced, instanced with colours). The normal pass draws one class at
  // a time with a material of its own, so three keeps one program per material and never rebuilds it mid-frame.
  const classes = useMemo<THREE.Object3D[][]>(() => Array.from({ length: RENDER_CLASS_COUNT }, () => []), []);
  const materials = useMemo(() => Array.from({ length: RENDER_CLASS_COUNT }, () => new THREE.MeshNormalMaterial()), []);
  const sync = useMemo(() => {
    const visit = (o: THREE.Object3D): void => {
      const m = o as THREE.Mesh;
      if ((m.isMesh || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) && skipsNormalPass(m.material)) skip.push(o);
      else if (m.isMesh) classes[renderClassOf(m as unknown as THREE.InstancedMesh)]!.push(o);
    };
    return () => {
      skip.length = 0;
      for (const c of classes) c.length = 0;
      scene.traverse(visit);
    };
  }, [scene, skip, classes]);
  useEffect(() => {
    if (!composer) return;
    const pass = composer.passes.find((p): p is NormalPass => p instanceof NormalPass);
    if (!pass) return;
    sync();
    const inner = (pass as unknown as { renderPass: { clearPass: { enabled: boolean }; overrideMaterialManager: { material: THREE.Material } | null } }).renderPass;
    const manager = inner.overrideMaterialManager;
    const original = pass.render;
    const originalMaterial = manager?.material;
    pass.render = function (this: NormalPass, ...args: Parameters<NormalPass["render"]>) {
      let n = 0;
      for (let i = 0; i < skip.length; i++) {
        const o = skip[i]!;
        if (o.visible) {
          o.visible = false;
          hidden[n++] = o;
        }
      }
      try {
        if (!manager) {
          original.apply(this, args);
          return;
        }
        // One draw per class: the others are hidden for it, and only the first clears the target.
        let first = true;
        for (let c = 0; c < RENDER_CLASS_COUNT; c++) {
          if (classes[c]!.length === 0) continue;
          const mark = n;
          for (let d = 0; d < RENDER_CLASS_COUNT; d++) {
            if (d === c) continue;
            const list = classes[d]!;
            for (let i = 0; i < list.length; i++) {
              const o = list[i]!;
              if (o.visible) {
                o.visible = false;
                hidden[n++] = o;
              }
            }
          }
          manager.material = materials[c]!;
          inner.clearPass.enabled = first;
          first = false;
          original.apply(this, args);
          for (let i = mark; i < n; i++) hidden[i]!.visible = true;
          n = mark;
        }
        if (first) original.apply(this, args);
      } finally {
        if (manager && originalMaterial) manager.material = originalMaterial;
        inner.clearPass.enabled = true;
        for (let i = 0; i < n; i++) hidden[i]!.visible = true;
      }
    };
    return () => {
      pass.render = original;
      if (manager && originalMaterial) manager.material = originalMaterial;
    };
  }, [composer, sync, skip, hidden, classes, materials]);
  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);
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
export interface PostFxProps {
  tier: QualityTier;
  /** Adaptive degrade level (task 23.20): 1 turns SSAO off, 2 also tilt-shift. Default 0. */
  degrade?: DegradeLevel;
  /** Day or night; sets the grain strength (much lighter at night). */
  ambience?: Ambience;
  /** Requested bloom intensity. Always capped. */
  bloomIntensity?: number;
  /** Fitted default camera distance; tilt-shift blur scales with the camera distance relative to it. */
  fitDistance?: number;
  /** Orbit controls, for the orbit target (camera distance is measured to it). */
  controls?: React.RefObject<OrbitControlsImpl | null>;
}

export function vignetteFor(ambience: Ambience): { offset: number; darkness: number } {
  return ambience === "night" ? { offset: 0.24, darkness: 0.66 } : { offset: 0.25, darkness: 0.6 };
}

/**
 * Postprocessing for the Village. Effects follow `qualityFlags(tier)`.
 * `low` uses the hull outline and no composer; `off` renders plain.
 */
export function PostFx({ tier, degrade = 0, ambience = "day", bloomIntensity = 0.5, fitDistance, controls }: PostFxProps) {
  const flags = effectiveFlags(tier, degrade);
  const [composer, setComposer] = useState<EffectComposerImpl | null>(null);
  const vignette = vignetteFor(ambience);
  const reduced = useReducedMotion();
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const grain = useMemo(() => new GrainEffect(), []);
  const ink = useMemo(() => new InkOutlineEffect(), []);
  const facePass = useMemo(() => new FacePass(scene, camera), [scene, camera]);
  const tilt = useMemo(
    // TiltShift2 options: a horizontal focus line through the screen centre; blur ramps up
    // over `taper` (a fraction of the screen diagonal) away from it.
    () =>
      new TiltShiftEffect({
        blur: TILT_BLUR_WIDE,
        taper: TILT_FOCUS_AREA + TILT_FEATHER,
        start: [0, 0.5],
        end: [1, 0.5],
      }),
    [],
  );
  useEffect(() => () => facePass.dispose(), [facePass]);
  // Blur follows the camera distance each frame by changing a uniform; the composer is never rebuilt.
  const target = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (!flags.tiltShift || !fitDistance) return;
    const orbit = controls?.current?.target;
    if (orbit) target.copy(orbit);
    else target.set(0, 0, 0);
    tilt.blur = tiltShiftBlurFor(camera.position.distanceTo(target), fitDistance);
  });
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
      tilt.dispose();
    },
    [grain, ink, tilt],
  );

  if (flags.outline === "hull")
    return (
      <>
        <HullOutline />
        <FaceLayers composer={false} />
      </>
    );
  if (flags.outline === "none") return <FaceLayers composer={false} />;

  // Children of EffectComposer must be elements, so effects are listed conditionally.
  return (
    <>
    <FaceLayers composer />
    {flags.ssao && <NormalPassTrim composer={composer} />}
    <EffectComposer ref={setComposer} multisampling={0} enableNormalPass={flags.ssao}>
      {flags.ssao ? <SSAO samples={16} radius={0.08} intensity={12} luminanceInfluence={0.6} resolutionScale={SSAO_RESOLUTION_SCALE} /> : <></>}
      {flags.outline === "post" ? <primitive object={ink} /> : <></>}
      <primitive object={facePass} />
      {flags.bloom ? (
        <Bloom intensity={cappedBloom(bloomIntensity)} luminanceThreshold={MIN_BLOOM_THRESHOLD} luminanceSmoothing={0.2} mipmapBlur />
      ) : (
        <></>
      )}
      {flags.tiltShift ? <primitive object={tilt} /> : <></>}
      {flags.vignette ? <Vignette eskil={false} offset={vignette.offset} darkness={vignette.darkness} /> : <></>}
      {flags.grain ? <primitive object={grain} /> : <></>}
    </EffectComposer>
    </>
  );
}
