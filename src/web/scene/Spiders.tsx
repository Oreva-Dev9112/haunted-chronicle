import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import type { QualityTier } from "../state/quality";
import { SPIDER_CAPACITY, creaturesShown, fillSpiders, newSpiderTracker, observeSpiders } from "./creatures";

const BODY = "#0c0911";

/** Pushes the three corners of a triangle (non-indexed). */
function tri(v: number[], a: number[], b: number[], c: number[]): void {
  v.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!);
}

/** A thin three-sided rod from `a` to `b`. */
function rod(v: number[], a: number[], b: number[], r: number): void {
  const ring = [
    [0, r],
    [-r * 0.87, -r * 0.5],
    [r * 0.87, -r * 0.5],
  ];
  // Two axes perpendicular to the rod: the rod runs mostly sideways, so use world up and the rod's side vector.
  const dx = b[0]! - a[0]!;
  const dz = b[2]! - a[2]!;
  const l = Math.sqrt(dx * dx + dz * dz) || 1;
  const sx = -dz / l;
  const sz = dx / l;
  const pts = (p: number[]) => ring.map(([u, w]) => [p[0]! + sx * u!, p[1]! + w!, p[2]! + sz * u!]);
  const pa = pts(a);
  const pb = pts(b);
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    tri(v, pa[i]!, pa[j]!, pb[i]!);
    tri(v, pa[j]!, pb[j]!, pb[i]!);
  }
}

/** A small flattened octahedron (a body part) at `cz` along the spider's length. */
function blob(v: number[], cz: number, rx: number, ry: number, rz: number): void {
  const top = [0, ry, cz];
  const bot = [0, -ry, cz];
  const ring = [
    [rx, 0, cz],
    [0, 0, cz + rz],
    [-rx, 0, cz],
    [0, 0, cz - rz],
  ];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tri(v, top, ring[j]!, ring[i]!);
    tri(v, bot, ring[i]!, ring[j]!);
  }
}

/** The spider: a head, a rounder abdomen and eight two-jointed legs, about 0.25 across, lying in the XZ plane (Y is up from the surface). One merged low-poly geometry. */
export function buildSpiderGeometry(): THREE.BufferGeometry {
  const v: number[] = [];
  blob(v, 0.05, 0.05, 0.035, 0.05);
  blob(v, -0.05, 0.065, 0.05, 0.075);
  for (const side of [1, -1]) {
    for (let i = 0; i < 4; i++) {
      const z0 = 0.07 - i * 0.045;
      const fan = (i - 1.5) * 0.06;
      const hip = [side * 0.04, 0.01, z0];
      const knee = [side * 0.1, 0.07, z0 + fan];
      const foot = [side * 0.15, -0.005, z0 + fan * 2.2];
      rod(v, hip, knee, 0.006);
      rod(v, knee, foot, 0.005);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Spiders on the walls and roofs of Sick houses (task 27, requirement 25): one InstancedMesh, one draw call. Cursed_View
 * only, none once finished. The count, the placement and the scatter on a heal come from `creatures.ts`; here the
 * matrices are written in place each frame. Spiders cast no shadow, and the material is transparent with no depth write (opaque in look), so the shadow and SSAO normal passes skip them (PostFx.skipsNormalPass) and the whole mesh is one draw call.
 */
export function Spiders({ view, quality = "high", reducedMotion }: { view: VillageViewModel; quality?: QualityTier; reducedMotion?: boolean }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const geometry = useMemo(buildSpiderGeometry, []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: BODY, transparent: true, depthWrite: false }), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  const ref = useRef<THREE.InstancedMesh>(null);
  const tracker = useMemo(newSpiderTracker, []);
  const prev = useRef<VillageViewModel | null>(null);
  const show = creaturesShown(view);
  const live = useRef({ show, quality, reduced });
  live.current.show = show;
  live.current.quality = quality;
  live.current.reduced = reduced;
  useEffect(() => {
    observeSpiders(tracker, prev.current, view, performance.now(), quality, reduced);
    prev.current = view;
  }, [view, tracker, quality, reduced]);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const cfg = live.current;
    const n = fillSpiders(tracker, cfg.show, cfg.quality, cfg.reduced, performance.now(), mesh.instanceMatrix.array as Float32Array);
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = n > 0;
  });
  return <instancedMesh ref={ref} name="house-spiders" args={[geometry, material, SPIDER_CAPACITY]} frustumCulled={false} userData={{ noHull: true }} />;
}
