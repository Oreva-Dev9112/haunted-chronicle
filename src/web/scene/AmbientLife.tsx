import { hyp } from "./hyp";
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { deriveVillageDetails } from "@core/scenery";
import type { VillageViewModel } from "@core/view";
import { getVillagerPositions } from "./Citizen";
import { buildHouseGroups } from "./Houses";
import {
  FLAG_HEIGHT,
  FLAG_LENGTH,
  FLAG_POLE_TOP,
  FLAG_AMPLITUDE,
  FLAG_SPEED,
  FLAG_WAVES,
  FIREFLIES_PER_ANCHOR,
  INITIAL_CROW,
  PUFFS_PER_CHIMNEY,
  SMOKE_LIFE_S,
  SMOKE_REST_S,
  WISPS_PER_HOUSE,
  WISP_LIFE_S,
  WISP_REST_S,
  ambientEffects,
  chimneyEmitters,
  crowPerches,
  crowPose,
  crowScare,
  crowState,
  keepCrowFromCamera,
  fireflyAnchors,
  fireflyState,
  flagYaw,
  newCrowPose,
  newParticlePose,
  particleSlots,
  smokeState,
  wispEmitters,
  wispState,
  type CrowState,
  type Emitter,
  type ParticleBudget,
  type ParticlePose,
  type ParticleSlot,
} from "./lifeMath";
import { FULL_WIND, newWind, windAt, windMood, type Wind, type WindMood } from "./wind";
import { getStartle } from "../state/startle";
import { crowStartled } from "./startle";

// ---- Soft point sprites -------------------------------------------------------------------

const POINT_VERTEX = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
uniform float uPixels;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixels / max(-mv.z, 0.001);
  vAlpha = aAlpha;
}`;
const POINT_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uSoft;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0 || vAlpha <= 0.0) discard;
  gl_FragColor = vec4(uColor, pow(1.0 - r, uSoft) * vAlpha);
  #include <colorspace_fragment>
}`;

function pointMaterial(color: string, additive: boolean, soft: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uSoft: { value: soft }, uPixels: { value: 600 } },
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

type StateFn = (slot: ParticleSlot, e: Emitter, tS: number, out: ParticlePose, wind: Readonly<Wind>) => ParticlePose;

/**
 * One Points object for a whole kind; every particle is updated in one useFrame without allocating.
 * With a wind mood, the shared wind is sampled once per emitter per frame (slots are grouped by
 * emitter), so a gust reaches each chimney or house in turn as it travels across the island.
 */
function ParticleField({ name, emitters, slots, state, color, additive, soft, renderOrder, mood }: {
  name: string;
  emitters: readonly Emitter[];
  slots: readonly ParticleSlot[];
  state: StateFn;
  color: string;
  additive: boolean;
  soft: number;
  renderOrder: number;
  mood?: WindMood;
}) {
  const count = slots.length;
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [count]);
  const material = useMemo(() => pointMaterial(color, additive, soft), [color, additive, soft]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  const pose = useMemo(newParticlePose, []);
  const wind = useMemo(newWind, []);
  useFrame(({ clock, camera, size, viewport }) => {
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 34;
    material.uniforms.uPixels!.value = (size.height * viewport.dpr) / (2 * Math.tan((fov * Math.PI) / 360));
    const t = clock.elapsedTime;
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const alpha = geometry.getAttribute("aAlpha") as THREE.BufferAttribute;
    const sz = geometry.getAttribute("aSize") as THREE.BufferAttribute;
    const p = pos.array as Float32Array;
    const a = alpha.array as Float32Array;
    const s = sz.array as Float32Array;
    let windEmitter = -1;
    for (let i = 0; i < count; i++) {
      const slot = slots[i]!;
      const e = emitters[slot.emitter]!;
      if (mood && slot.emitter !== windEmitter) {
        windEmitter = slot.emitter;
        windAt(t * 1000, e.x, e.z, mood, false, wind);
      }
      state(slot, e, t, pose, wind);
      p[i * 3] = pose.x;
      p[i * 3 + 1] = pose.y;
      p[i * 3 + 2] = pose.z;
      a[i] = pose.alpha;
      s[i] = pose.alpha > 0 ? pose.size : 0;
    }
    pos.needsUpdate = true;
    alpha.needsUpdate = true;
    sz.needsUpdate = true;
  });
  if (count === 0) return null;
  return <points name={name} geometry={geometry} material={material} frustumCulled={false} renderOrder={renderOrder} />;
}

/** Pale ghost wisps drifting up and out of dark or sick houses (cursed view only). */
export function GhostWisps({ view, budget }: { view: VillageViewModel; budget: ParticleBudget }) {
  const emitters = useMemo(() => wispEmitters(view), [view.ambience, view.citizens, view.districts]);
  const slots = useMemo(() => particleSlots(emitters, WISPS_PER_HOUSE, budget.wisps, WISP_LIFE_S, WISP_REST_S), [emitters, budget.wisps]);
  return <ParticleField name="ghost-wisps" emitters={emitters} slots={slots} state={wispState} color="#cfe6ee" additive soft={1.6} renderOrder={5} mood={windMood(view.ambience)} />;
}

/** Soft puffs rising from a deterministic subset of chimneys (both views, more by day). */
export function ChimneySmoke({ view, budget }: { view: VillageViewModel; budget: ParticleBudget }) {
  const emitters = useMemo(() => {
    const seeds = new Map(view.citizens.map((c) => [c.path, c.seed]));
    const houses = [...buildHouseGroups(view)].flatMap(([model, list]) => list.map((h) => ({ model, tile: h.tile, seed: seeds.get(h.path) ?? 0 })));
    return chimneyEmitters(houses, view.ambience);
  }, [view.citizens, view.ambience]);
  const slots = useMemo(() => particleSlots(emitters, PUFFS_PER_CHIMNEY, budget.smoke, SMOKE_LIFE_S, SMOKE_REST_S), [emitters, budget.smoke]);
  const night = view.ambience === "night";
  return <ParticleField name="chimney-smoke" emitters={emitters} slots={slots} state={smokeState} color={night ? "#5d6563" : "#f4f1ea"} additive={false} soft={1.2} renderOrder={5} mood={windMood(view.ambience)} />;
}

/** Warm blinking points near the lanterns and houses of Freed Districts (cursed view only). */
export function Fireflies({ view, budget }: { view: VillageViewModel; budget: ParticleBudget }) {
  const emitters = useMemo(() => fireflyAnchors(view), [view.ambience, view.citizens, view.districts]);
  const slots = useMemo(() => particleSlots(emitters, FIREFLIES_PER_ANCHOR, budget.fireflies, 1, [0, 0]), [emitters, budget.fireflies]);
  return <ParticleField name="fireflies" emitters={emitters} slots={slots} state={fireflyState} color="#ffd36a" additive soft={2.2} renderOrder={6} />;
}

// ---- Fence crows --------------------------------------------------------------------------

const CROW_GEOMETRY = (() => {
  const wings = new THREE.BufferGeometry();
  wings.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
    -0.28, 0.08, 0, 0, 0.15, 0.04, -0.05, 0.08, -0.03,
    0.28, 0.08, 0, 0, 0.15, 0.04, 0.05, 0.08, -0.03,
  ]), 3));
  const body = new THREE.OctahedronGeometry(0.1, 0).scale(0.7, 0.8, 1.6).translate(0, 0.08, 0);
  body.deleteAttribute("uv");
  body.deleteAttribute("normal");
  const merged = mergeGeometries([wings, body.index ? body.toNonIndexed() : body])!;
  merged.computeVertexNormals();
  return merged;
})();
const CROW_MATERIAL = new THREE.MeshBasicMaterial({ color: "#0a0d0d", side: THREE.DoubleSide });
const CROW_SCALE = 0.6;

/** Crows sit on the fence runs and fly off when a citizen walks by, then land again (cursed view only). */
export function FenceCrows({ view, budget }: { view: VillageViewModel; budget: ParticleBudget }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const perches = useMemo(() => {
    const tileByPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
    const details = deriveVillageDetails(
      view.districts.map((d) => ({ id: d.id, seedAnchor: d.seedAnchor, citizenTiles: d.citizenPaths.flatMap((p) => (tileByPath.has(p) ? [tileByPath.get(p)!] : [])) })),
    );
    return crowPerches(details.borders, budget.crows);
  }, [view.citizens, view.districts, budget.crows]);
  const states = useMemo<Readonly<CrowState>[]>(() => perches.map(() => INITIAL_CROW), [perches]);
  const work = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), pose: newCrowPose() }), []);
  const seen = useRef(getStartle().seq);
  useFrame(({ clock, camera }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const nowMs = clock.elapsedTime * 1000;
    const v = getVillagerPositions();
    // A lightning strike scatters the crows on the fences near the bolt; they land again a few seconds later (task 23.27).
    const startle = getStartle();
    const struck = startle.seq !== seen.current;
    seen.current = startle.seq;
    for (let i = 0; i < perches.length; i++) {
      const perch = perches[i]!;
      if (struck && crowStartled(perch.x, perch.z, startle.x, startle.z, startle.worldRadius)) states[i] = crowScare(states[i]!, Math.max(nowMs, startle.atMs));
      let nearest = Infinity;
      for (let k = 0; k < v.visible.length; k++) {
        if (!v.visible[k]) continue;
        const d = hyp(v.x[k]! - perch.x, v.z[k]! - perch.z);
        if (d < nearest) nearest = d;
      }
      const next = crowState(states[i]!, nearest, nowMs);
      states[i] = next;
      const pose = keepCrowFromCamera(crowPose(perch, next, nowMs, i, work.pose), camera.position.x, camera.position.y, camera.position.z);
      const flap = pose.flight > 0.01 ? Math.sin(clock.elapsedTime * 13 + i) * 1.3 : 1;
      work.p.set(pose.x, pose.y, pose.z);
      work.q.setFromAxisAngle(work.up, pose.heading);
      work.s.set(CROW_SCALE * (0.3 + 0.7 * pose.flight), CROW_SCALE * (1 + (flap - 1) * pose.flight), CROW_SCALE);
      work.m.compose(work.p, work.q, work.s);
      mesh.setMatrixAt(i, work.m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  if (perches.length === 0) return null;
  return <instancedMesh key={perches.length} ref={ref} name="fence-crows" args={[CROW_GEOMETRY, CROW_MATERIAL, perches.length]} frustumCulled={false} />;
}

// ---- Castle flag --------------------------------------------------------------------------

/** One time uniform for the flag; 0 under reduced motion, so the cloth is still. */
const FLAG_TIME = { value: 0 };
/** Shared wind strength at the castle (flagWave's `strength`); 1 under reduced motion (the still cloth as before). */
const FLAG_WIND = { value: 1 };
const FLAG_WIND_SAMPLE = newWind();
/** The cloth points downwind; the base wind direction is constant. */
const FLAG_YAW = flagYaw(FULL_WIND);
const POLE_RADIUS = 0.02;
const FLAG_GEOMETRY = new THREE.PlaneGeometry(FLAG_LENGTH, FLAG_HEIGHT, 10, 3)
  .translate(FLAG_LENGTH / 2 + POLE_RADIUS, 0, 0)
  .rotateY(Math.PI / 2);

function flagMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: "#c23a2c", roughness: 0.85, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = FLAG_TIME;
    shader.uniforms.uFlagWind = FLAG_WIND;
    shader.vertexShader = "uniform float uFlagTime;\nuniform float uFlagWind;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
  {
    float u = clamp((-position.z - ${POLE_RADIUS.toFixed(3)}) / ${FLAG_LENGTH.toFixed(3)}, 0.0, 1.0);
    transformed.x += ${FLAG_AMPLITUDE.toFixed(4)} * uFlagWind * u * sin(u * ${(FLAG_WAVES * Math.PI * 2).toFixed(4)} - uFlagTime * ${FLAG_SPEED.toFixed(3)});
  }`,
    );
  };
  m.customProgramCacheKey = () => "hc-flag";
  return m;
}

/** A small cloth flag on the castle's top pole (model 22), waving; still with reduced motion. */
export function CastleFlag({ view, reducedMotion }: { view: VillageViewModel; reducedMotion: boolean }) {
  const material = useMemo(flagMaterial, []);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => { material.color.set(view.ambience === "night" ? "#6a2620" : "#c23a2c"); }, [material, view.ambience]);
  const mood = windMood(view.ambience);
  useFrame(({ clock }) => {
    FLAG_TIME.value = reducedMotion ? 0 : clock.elapsedTime;
    FLAG_WIND.value = reducedMotion ? 1 : windAt(clock.elapsedTime * 1000, FLAG_POLE_TOP[0], FLAG_POLE_TOP[2], mood, false, FLAG_WIND_SAMPLE).strength;
  });
  return <mesh name="castle-flag" geometry={FLAG_GEOMETRY} material={material} position={[FLAG_POLE_TOP[0], FLAG_POLE_TOP[1] - 0.02 - FLAG_HEIGHT / 2, FLAG_POLE_TOP[2]]} rotation={[0, FLAG_YAW, 0]} castShadow />;
}

/** All ambient and spooky life, gated by view: the cursed-only kinds never render in cozy. */
export function AmbientLife({ view, budget, reducedMotion }: { view: VillageViewModel; budget: ParticleBudget; reducedMotion: boolean }) {
  const on = ambientEffects(view.ambience);
  return (
    <group name="ambient-life">
      {on.wisps && budget.wisps > 0 && <GhostWisps view={view} budget={budget} />}
      {on.smoke && budget.smoke > 0 && <ChimneySmoke view={view} budget={budget} />}
      {on.fireflies && budget.fireflies > 0 && <Fireflies view={view} budget={budget} />}
      {on.crows && budget.crows > 0 && <FenceCrows view={view} budget={budget} />}
      {on.flag && <CastleFlag view={view} reducedMotion={reducedMotion} />}
    </group>
  );
}
