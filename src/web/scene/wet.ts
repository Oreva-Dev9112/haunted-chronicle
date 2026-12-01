import * as THREE from "three";
import { WET_ROOF_DARKEN, WET_ROOF_ROUGHNESS, lerpTo } from "./rainMath";

/**
 * Wet roofs (cursed only). The kit has two shared materials, so the houses use a cursed-only clone of
 * each, made once and swapped in by view (Cozy keeps the shared originals untouched). When it rains
 * the clones lose roughness and darken a little; at wetness 0 they equal the originals.
 */
interface WetClone {
  material: THREE.MeshStandardMaterial;
  roughness: number;
  color: THREE.Color;
}
const bySource = new Map<THREE.Material, THREE.Material>();
const clones: WetClone[] = [];
let lastWet = 0;

function cloneOne(m: THREE.Material): THREE.Material {
  const std = m as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return m;
  const hit = bySource.get(m);
  if (hit) return hit;
  const clone = std.clone();
  bySource.set(m, clone);
  clones.push({ material: clone, roughness: std.roughness, color: std.color.clone() });
  applyOne(clones[clones.length - 1]!, lastWet);
  return clone;
}

function applyOne(c: WetClone, wet: number): void {
  c.material.roughness = lerpTo(c.roughness, WET_ROOF_ROUGHNESS, wet);
  c.material.color.copy(c.color).multiplyScalar(lerpTo(1, WET_ROOF_DARKEN, wet));
}

/** The cursed-only (wet-able) twin of a kit material, made once. Non-standard materials are returned as they are. */
export function wetMaterialFor<T extends THREE.Material | THREE.Material[]>(material: T): T {
  return (Array.isArray(material) ? material.map(cloneOne) : cloneOne(material as THREE.Material)) as T;
}

/** Sets how wet the cursed roofs are (0 dry, 1 soaked). Cheap when unchanged. */
export function setRoofWetness(wet: number): void {
  if (Math.abs(wet - lastWet) < 0.004 && !(wet === 0 && lastWet !== 0)) return;
  lastWet = wet;
  for (const c of clones) applyOne(c, wet);
}
export const getRoofWetness = (): number => lastWet;
