import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import type { Tombstone } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { SecretGraveCard, TombstoneCard } from "../ui/GraveCards";
import { captionFor, speakOnClick, usePlayingVoice } from "../state/voice";
import { toonGradient } from "./Citizen";
import {
  DEATH,
  REVIVAL,
  CRACK_KEY,
  atlasKey,
  deathSequence,
  layoutAtlas,
  graveSpots,
  newDeathPose,
  newRevivalPose,
  revivalSequence,
  seatAlpha,
  seatTimes,
  tombSpots,
  type StoneSpot,
} from "./death";
import { CANDLE, CANDLE_SPOTS, GRAVE_STONE_SCALE, TOMB_SCALE, candleGeometry, stoneGeometry } from "./graveGeometry";
import { drawGlowDisc, drawTombAtlas, toTexture } from "./graveTextures";
import { acquireGhost, releaseGhost, setGhost } from "./ghostPool";
import { newRiseRig, resetRisers, stepRisers, type RiseRig } from "./graveLife";

/** How a stone moves: 1 = a death (the stone rises), 2 = a revival (the stone sinks away). */
export interface StoneSeq {
  mode: 1 | 2;
  startMs: number;
}
/** Path -> running sequence. Written by DeathScene, read here every frame while it holds anything. */
export type StoneSeqs = Map<string, StoneSeq>;

/** A headstone below the ground: its whole height plus the mound (at scale TOMB_SCALE). */
const TOMB_DROP = 1.55;
/**
 * Stones grow with the village so they read from the default camera: that camera backs off as the island grows, and a
 * house is a few pixels wide on a big village. 1 up to a fit distance of 28 (a small village), 1.9 at most.
 */
export function stoneBoost(fitDistance: number): number {
  return Number.isFinite(fitDistance) ? Math.min(1.9, Math.max(1, fitDistance / 28)) : 1;
}
/** A candle stands as big as the stone around it. */
const CANDLE_SCALE = TOMB_SCALE * CANDLE.scale;
/** Where the faint seated ghost sits, beside the stone's right side (stone frame), and how tall it is. */
const SEAT = { x: 0.85, z: 0.35, size: 0.55, squat: 0.7 } as const;

const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const Q = new THREE.Quaternion();
const S = new THREE.Vector3();
const E = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);
const deathScratch = newDeathPose();
const revivalScratch = newRevivalPose();

export interface StonePose {
  /** 0 below the ground .. 1 in place. */
  rise: number;
  /** 1 when the candles burn. */
  candles: number;
  /** A sequence is still moving this stone. */
  active: boolean;
}
export const newStonePose = (): StonePose => ({ rise: 1, candles: 1, active: false });

/** Pure: where a stone stands `nowMs` into its sequence (none: at rest). Writes into `out`. */
export function stonePose(seq: StoneSeq | undefined, nowMs: number, reduced: boolean, out: StonePose): StonePose {
  if (!seq) {
    out.rise = 1;
    out.candles = 1;
    out.active = false;
  } else if (seq.mode === 1) {
    const p = deathSequence(nowMs - seq.startMs, reduced, deathScratch);
    out.rise = p.stoneRise;
    out.candles = p.candlesOn;
    out.active = !reduced && nowMs - seq.startMs < DEATH.totalMs;
  } else {
    const p = revivalSequence(nowMs - seq.startMs, reduced, revivalScratch);
    out.rise = 1 - p.stoneSink;
    // The candles go out as the stone starts to sink.
    out.candles = p.stoneSink > 0.05 ? 0 : 1;
    out.active = !reduced && nowMs - seq.startMs < REVIVAL.totalMs;
  }
  return out;
}

// ---- Materials -------------------------------------------------------------------------------------------------------

interface StoneUniforms {
  glow: { value: number };
}

/**
 * Stone: a toon material that reads its texture through a per-instance rect (`uvRect`, the stone's cell of the atlas). The
 * pure red of the cracked stone's crack is lit as an emissive colour (the bloom picks that up, no light is used); no other
 * cell holds that red.
 */
function makeStoneMaterial(map: THREE.Texture, u: StoneUniforms): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({ color: "#ffffff", map, gradientMap: toonGradient() });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = u.glow;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 uvRect;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\n#ifdef USE_MAP\n  vMapUv = vMapUv * uvRect.zw + uvRect.xy;\n#endif");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uGlow;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
  float crackMask = smoothstep( 0.30, 0.62, diffuseColor.r - max( diffuseColor.g, diffuseColor.b ) );
  totalEmissiveRadiance += vec3( 1.0, 0.16, 0.08 ) * crackMask * uGlow;`,
      );
  };
  m.customProgramCacheKey = () => "gravestone";
  return m;
}

/**
 * The candles (wax and flame in one mesh, vertex colours): unlit, transparent with no depth write (the SSAO normal pass leaves
 * them out). In the vertex shader the flame (`isFlame`) flickers (height, width, a little sway, a phase per candle) and shrinks to
 * nothing where the candle is not lit (`lit` per instance). `flick` is 0 under reduced motion.
 */
function makeCandleMaterial(time$: { value: number }, flick$: { value: number }): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false, transparent: true, depthWrite: false });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time$;
    shader.uniforms.uFlick = flick$;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float isFlame;\nattribute float lit;\nuniform float uTime;\nuniform float uFlick;").replace(
      "#include <begin_vertex>",
      `vec3 transformed = vec3( position );
#ifdef USE_INSTANCING
  if ( isFlame > 0.5 ) {
    vec3 base = vec3( 0.0, ${CANDLE.h.toFixed(4)}, 0.0 );
    float ph = instanceMatrix[ 3 ].x * 12.9898 + instanceMatrix[ 3 ].z * 78.233;
    float fl = uFlick * ( 0.5 * sin( uTime * 17.0 + ph ) + 0.35 * sin( uTime * 29.0 + ph * 1.7 ) + 0.15 * sin( uTime * 7.0 + ph * 0.6 ) );
    vec3 d = transformed - base;
    d.y *= 1.0 + 0.3 * fl;
    d.xz *= 1.0 - 0.14 * fl;
    d.x += uFlick * 0.006 * sin( uTime * 11.0 + ph );
    transformed = base + d * lit;
  }
#endif`,
    );
  };
  m.customProgramCacheKey = () => "candle";
  return m;
}

// ---- Per-frame work (module functions: nothing is allocated) -------------------------------------------------------------

interface Rig {
  spots: readonly StoneSpot[];
  seqs: StoneSeqs;
  tombs: THREE.InstancedMesh | null;
  candles: THREE.InstancedMesh | null;
  /** Per candle: 1 where it burns. */
  lit: Float32Array;
  /** Ghost pool slot of each stone's seated ghost (-1: none), and its visit schedule. */
  slots: Int16Array;
  sit: Float32Array;
  period: Float32Array;
  phase: Float32Array;
  pose: StonePose;
  /** The ghosts that now and then rise from a headstone or a secret grave (task 23.27), and where they may rise from. */
  risers: RiseRig;
  seeds: number[];
  graveSpots: readonly StoneSpot[];
  reduced: boolean;
  /** Size of the stones against their base size (stoneBoost). */
  boost: number;
  time: { value: number };
}
const newRig = (time: { value: number }): Rig => ({
  spots: [],
  seqs: new Map(),
  tombs: null,
  candles: null,
  lit: new Float32Array(0),
  slots: new Int16Array(0),
  sit: new Float32Array(0),
  period: new Float32Array(0),
  phase: new Float32Array(0),
  pose: newStonePose(),
  risers: newRiseRig(),
  seeds: [],
  graveSpots: [],
  reduced: false,
  boost: 1,
  time,
});

/** Writes stone i and its two candles for a rise (0..1) and a candle state (0 or 1). */
function writeStone(rig: Rig, i: number, rise: number, candles: number): void {
  const tombs = rig.tombs;
  const mesh = rig.candles;
  const s = rig.spots[i];
  if (!tombs || !mesh || !s) return;
  const k = rig.boost;
  const drop = (1 - rise) * TOMB_DROP * k;
  Q.setFromAxisAngle(UP, s.yaw);
  tombs.setMatrixAt(i, M.compose(P.set(s.x, s.y - drop, s.z), Q, S.setScalar(TOMB_SCALE * k)));
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  for (let j = 0; j < CANDLE_SPOTS.length; j++) {
    const spot = CANDLE_SPOTS[j]!;
    const lx = spot[0] * TOMB_SCALE * k;
    const lz = spot[2] * TOMB_SCALE * k;
    const x = s.x + lx * c + lz * n;
    const z = s.z - lx * n + lz * c;
    const y = s.y + spot[1] * TOMB_SCALE * k - drop;
    mesh.setMatrixAt(i * 2 + j, M.compose(P.set(x, y, z), Q, S.setScalar(CANDLE_SCALE * k)));
    rig.lit[i * 2 + j] = candles;
  }
}

function markDirty(rig: Rig): void {
  if (rig.tombs) rig.tombs.instanceMatrix.needsUpdate = true;
  if (rig.candles) {
    rig.candles.instanceMatrix.needsUpdate = true;
    const lit = rig.candles.geometry.getAttribute("lit") as THREE.InstancedBufferAttribute;
    (lit.array as Float32Array).set(rig.lit);
    lit.needsUpdate = true;
  }
}

/** Every stone at its place for the moment `nowMs` (a stone in a sequence is where the sequence has it). */
function writeAll(rig: Rig, nowMs: number): void {
  for (let i = 0; i < rig.spots.length; i++) {
    stonePose(rig.seqs.get(rig.spots[i]!.path), nowMs, rig.reduced, rig.pose);
    writeStone(rig, i, rig.pose.rise, rig.pose.candles);
  }
  markDirty(rig);
}

/** One frame: the stones in a sequence, the candle clock and the faint ghosts that sit beside resting stones. */
function stepGraveyard(rig: Rig, nowMs: number): void {
  rig.time.value = nowMs / 1000;
  stepRisers(rig.risers, nowMs, rig.seeds, rig.graveSpots, rig.reduced, rig.boost);
  const spots = rig.spots;
  const n = spots.length;
  if (n === 0) return;
  const running = rig.seqs.size > 0;
  if (running) {
    for (let i = 0; i < n; i++) {
      const path = spots[i]!.path;
      const seq = rig.seqs.get(path);
      if (!seq) continue;
      stonePose(seq, nowMs, rig.reduced, rig.pose);
      writeStone(rig, i, rig.pose.rise, rig.pose.candles);
      // A finished death is a stone at rest (its last pose is the rest pose). A revival's stone stays sunk until it is removed.
      if (seq.mode === 1 && !rig.pose.active) rig.seqs.delete(path);
    }
    markDirty(rig);
  }
  for (let i = 0; i < n; i++) {
    const s = spots[i]!;
    const alpha = rig.reduced || (running && rig.seqs.has(s.path)) ? 0 : seatAlpha(rig.sit[i]!, rig.period[i]!, rig.phase[i]!, nowMs);
    if (alpha > 0.003) {
      if (rig.slots[i]! < 0) rig.slots[i] = acquireGhost();
      const slot = rig.slots[i]!;
      if (slot >= 0) {
        const c = Math.cos(s.yaw);
        const sn = Math.sin(s.yaw);
        const k = rig.boost;
        setGhost(slot, s.x + SEAT.x * k * c + SEAT.z * k * sn, s.y, s.z - SEAT.x * k * sn + SEAT.z * k * c, SEAT.size * k, alpha, SEAT.squat);
      }
    } else if (rig.slots[i]! >= 0) {
      releaseGhost(rig.slots[i]!);
      rig.slots[i] = -1;
    }
  }
}

// ---- The component --------------------------------------------------------------------------------------------------------

interface Picked {
  kind: "tomb" | "grave";
  path: string;
}

/** Writes the secret graves (instances nT.. of the stone mesh): a little crooked, smaller than a headstone. */
function writeGraves(mesh: THREE.InstancedMesh, graves: readonly StoneSpot[], first: number, boost: number): void {
  graves.forEach((g, j) => {
    Q.setFromEuler(E.set(0, g.yaw * 1.6, g.yaw * 0.5));
    mesh.setMatrixAt(first + j, M.compose(P.set(g.x, g.y, g.z), Q, S.setScalar(GRAVE_STONE_SCALE * boost)));
  });
  mesh.instanceMatrix.needsUpdate = true;
}

/**
 * Dead files' headstones and secret graves: one instanced mesh for all stones (a dead file's engraved headstone, and a secret
 * grave's darker cracked stone that glows red in the crack), one for the candles, one for the red glow on the ground under the
 * graves. Cursed only (the Cozy view holds no tombstones and no gravestones).
 */
export function Graveyard({ view, leaving, seqs, reducedMotion, fitDistance = 0 }: { view: VillageViewModel; leaving: readonly Tombstone[]; seqs: StoneSeqs; reducedMotion: boolean; fitDistance?: number }) {
  const time$ = useMemo(() => ({ value: 0 }), []);
  const flick$ = useMemo(() => ({ value: reducedMotion ? 0 : 1 }), [reducedMotion]);
  const glow$ = useMemo(() => ({ value: 3.6 }), []);
  const rig = useMemo(() => newRig(time$), [time$]);
  const clock = useThree((st) => st.clock);
  const boost = stoneBoost(fitDistance);

  const all = useMemo(() => [...view.tombstones, ...leaving], [view.tombstones, leaving]);
  const spots = useMemo(() => tombSpots(all), [all]);
  const byPath = useMemo(() => new Map(all.map((t) => [t.path, t])), [all]);
  const graves = useMemo(() => graveSpots(view), [view.citizens]);
  const nT = spots.length;
  const nG = graves.length;
  const stoneCap = Math.max(1, nT + nG);
  const candleCap = Math.max(2, nT * 2);
  const glowCap = Math.max(1, nG);

  // One atlas page for every stone (the cracked stone of the graves is one more cell), rebuilt only when the set of stones changes.
  const key = `${atlasKey(spots.map((s) => s.path))}|${nG > 0 ? "crack" : ""}`;
  const layout = useMemo(() => layoutAtlas(spots.map((s) => s.path), nG > 0), [key]);
  const atlas = useMemo(() => toTexture(drawTombAtlas(layout)), [layout]);
  const blank = useMemo(() => toTexture(null), []);
  const glowTex = useMemo(() => toTexture(drawGlowDisc(), false), []);
  useEffect(() => () => atlas.dispose(), [atlas]);
  useEffect(() => () => glowTex.dispose(), [glowTex]);
  useEffect(() => () => blank.dispose(), [blank]);

  const stoneMaterial = useMemo(() => makeStoneMaterial(blank, { glow: glow$ }), [blank, glow$]);
  const candleMaterial = useMemo(() => makeCandleMaterial(time$, flick$), [time$, flick$]);
  const glowMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(1, 0.55, 0.5), transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }),
    [glowTex],
  );
  useEffect(() => () => stoneMaterial.dispose(), [stoneMaterial]);
  useEffect(() => () => candleMaterial.dispose(), [candleMaterial]);
  useEffect(() => () => glowMaterial.dispose(), [glowMaterial]);

  // Geometries with their per-instance attributes, sized to the number of stones (an InstancedMesh cannot grow).
  const stoneGeo = useMemo(() => {
    const g = stoneGeometry();
    g.setAttribute("uvRect", new THREE.InstancedBufferAttribute(new Float32Array(stoneCap * 4), 4));
    return g;
  }, [stoneCap]);
  const candleGeo = useMemo(() => {
    const g = candleGeometry();
    g.setAttribute("lit", new THREE.InstancedBufferAttribute(new Float32Array(candleCap), 1));
    return g;
  }, [candleCap]);
  const glowGeo = useMemo(() => new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2), []);
  useEffect(() => () => stoneGeo.dispose(), [stoneGeo]);
  useEffect(() => () => candleGeo.dispose(), [candleGeo]);
  useEffect(() => () => glowGeo.dispose(), [glowGeo]);

  const tombs = useRef<THREE.InstancedMesh>(null);
  const candles = useRef<THREE.InstancedMesh>(null);
  const glows = useRef<THREE.InstancedMesh>(null);

  // Atlas page and rects follow the set of stones (the graves all read the cracked cell).
  useLayoutEffect(() => {
    stoneMaterial.map = atlas;
    const attr = stoneGeo.getAttribute("uvRect") as THREE.InstancedBufferAttribute;
    const crack = layout.rects.get(CRACK_KEY);
    const rect = (path: string, i: number): void => {
      const r = layout.rects.get(path);
      if (r) attr.setXYZW(i, r.u0, r.v0, r.du, r.dv);
    };
    spots.forEach((s, i) => rect(s.path, i));
    for (let j = 0; j < nG; j++) if (crack) attr.setXYZW(nT + j, crack.u0, crack.v0, crack.du, crack.dv);
    attr.needsUpdate = true;
  }, [atlas, layout, spots, stoneGeo, stoneMaterial, nT, nG]);

  // The stones, their candles and their seated ghosts: placed for now, then moved by the frame step while a sequence runs.
  useLayoutEffect(() => {
    rig.reduced = reducedMotion;
    rig.boost = boost;
    rig.spots = spots;
    rig.seqs = seqs;
    rig.tombs = tombs.current;
    rig.candles = candles.current;
    rig.lit = new Float32Array(candleCap);
    for (const slot of rig.slots) if (slot >= 0) releaseGhost(slot);
    resetRisers(rig.risers);
    rig.graveSpots = [...spots, ...graves];
    rig.seeds = rig.graveSpots.map((g) => g.seed);
    rig.slots = new Int16Array(nT).fill(-1);
    rig.sit = new Float32Array(nT);
    rig.period = new Float32Array(nT);
    rig.phase = new Float32Array(nT);
    spots.forEach((s, i) => {
      const t = seatTimes(s.seed);
      rig.sit[i] = t.sitMs;
      rig.period[i] = t.periodMs;
      rig.phase[i] = t.phaseMs;
    });
    const stones = tombs.current;
    if (stones) {
      stones.count = nT + nG;
      stones.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    }
    const sticks = candles.current;
    if (sticks) {
      sticks.count = nT * 2;
      sticks.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    }
    writeAll(rig, clock.elapsedTime * 1000);
    if (stones) writeGraves(stones, graves, nT, boost);
    return () => {
      for (const slot of rig.slots) if (slot >= 0) releaseGhost(slot);
      rig.slots = new Int16Array(0);
      resetRisers(rig.risers);
    };
  }, [rig, spots, graves, seqs, reducedMotion, stoneCap, candleCap, nT, nG, clock, boost]);
  useLayoutEffect(() => {
    flick$.value = reducedMotion ? 0 : 1;
  }, [flick$, reducedMotion]);

  // The red glow on the ground under each secret grave.
  useLayoutEffect(() => {
    const glow = glows.current;
    if (!glow) return;
    graves.forEach((g, i) => glow.setMatrixAt(i, M.compose(P.set(g.x, g.y + 0.03, g.z + 0.12), Q.identity(), S.set(1, 1, 1))));
    glow.count = nG;
    glow.instanceMatrix.needsUpdate = true;
  }, [graves, nG, glowCap]);

  useFrame(({ clock: c }) => {
    stepGraveyard(rig, c.elapsedTime * 1000);
  });

  // Hover and click: the stone under the pointer is a headstone (the first nT instances) or a secret grave.
  const [hover, setHover] = useState<Picked | null>(null);
  const [selected, setSelected] = useState<Picked | null>(null);
  const shown = selected ?? hover;
  const nowMs = useMemo(() => Date.now(), [shown?.path]);
  const pickOf = (id: number | undefined): Picked | null => {
    if (id === undefined) return null;
    const s = id < nT ? spots[id] : graves[id - nT];
    return s ? { kind: id < nT ? "tomb" : "grave", path: s.path } : null;
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const p = pickOf(e.instanceId);
    if (p) setHover((cur) => (cur && cur.kind === p.kind && cur.path === p.path ? cur : p));
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const p = pickOf(e.instanceId);
    if (!p) return;
    const pinned = selected !== null && selected.kind === p.kind && selected.path === p.path;
    setSelected(pinned ? null : p);
    if (!pinned) speakOnClick(p.kind === "tomb" ? { kind: "tombstone" } : { kind: "secretGrave" });
  };
  const playing = usePlayingVoice();
  const caption = shown && selected && shown.kind === selected.kind && shown.path === selected.path ? captionFor(playing, shown.kind === "tomb" ? { kind: "tombstone" } : { kind: "secretGrave" }, true) : null;
  const spotOf = shown ? (shown.kind === "tomb" ? spots.find((s) => s.path === shown.path) : graves.find((g) => g.path === shown.path)) : undefined;
  const tombstone = shown?.kind === "tomb" ? byPath.get(shown.path) : undefined;
  const cardHeight = (shown?.kind === "tomb" ? 1.7 : 1.3) * boost;

  return (
    <group name="graveyard">
      <instancedMesh
        key={`s${stoneCap}`}
        name="gravestones"
        ref={tombs}
        args={[stoneGeo, stoneMaterial, stoneCap]}
        castShadow
        receiveShadow
        frustumCulled={false}
        visible={nT + nG > 0}
        onPointerOver={onMove}
        onPointerMove={onMove}
        onPointerOut={() => setHover(null)}
        onClick={onClick}
      />
      <instancedMesh key={`c${candleCap}`} name="candles" ref={candles} args={[candleGeo, candleMaterial, candleCap]} frustumCulled={false} visible={nT > 0} renderOrder={5} raycast={() => null} userData={{ noHull: true }} />
      <instancedMesh key={`l${glowCap}`} name="grave-glow" ref={glows} args={[glowGeo, glowMaterial, glowCap]} frustumCulled={false} visible={nG > 0} renderOrder={2} raycast={() => null} userData={{ noHull: true }} />
      {shown && spotOf && (
        <group position={[spotOf.x, spotOf.y + cardHeight, spotOf.z]}>
          <Html center style={{ pointerEvents: "none" }}>
            {shown.kind === "tomb" && tombstone && <TombstoneCard tombstone={tombstone} nowMs={nowMs} caption={caption} />}
            {shown.kind === "grave" && <SecretGraveCard path={shown.path} lines={view.details[shown.path]?.secretLines ?? []} caption={caption} />}
          </Html>
        </group>
      )}
    </group>
  );
}
