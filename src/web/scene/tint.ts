import * as THREE from "three";
import type { VillageViewModel } from "@core/view";

/** Night colours from the prototype's material variants (Big3.tsx): dark, lit (freed) and sick. */
export const NIGHT_DARK = "#6a6c80";
export const NIGHT_LIT = "#d8c8a4";
export const NIGHT_SICK = "#c06a5e";

const key = (t: { q: number; r: number }): string => `${t.q},${t.r}`;

/**
 * Instance tint per district id at night, from the view model only. Freed districts are lit,
 * sick ones red, everything else dark. Empty at day: nothing is tinted by state.
 */
export function districtNightTints(view: Pick<VillageViewModel, "ambience" | "districts">): Map<string, THREE.Color> {
  const out = new Map<string, THREE.Color>();
  if (view.ambience !== "night") return out;
  for (const d of view.districts) {
    out.set(d.id, new THREE.Color(d.decor !== null ? NIGHT_LIT : d.redGlow ? NIGHT_SICK : NIGHT_DARK));
  }
  return out;
}

/** Tint for each house tile ("q,r") at night. Empty at day. */
export function houseNightTints(view: Pick<VillageViewModel, "ambience" | "districts" | "citizens">): Map<string, THREE.Color> {
  const byDistrict = districtNightTints(view);
  const out = new Map<string, THREE.Color>();
  if (byDistrict.size === 0) return out;
  const dark = new THREE.Color(NIGHT_DARK);
  const sick = new THREE.Color(NIGHT_SICK);
  for (const c of view.citizens) out.set(key(c.tile), c.redTint ? sick : (byDistrict.get(c.districtId) ?? dark));
  return out;
}

/** Castle tint at night: dark when the view says so, otherwise none. Empty map means no tint. */
export function castleNightTints(view: Pick<VillageViewModel, "ambience" | "castle">, tile: { q: number; r: number }): Map<string, THREE.Color> {
  const out = new Map<string, THREE.Color>();
  if (view.ambience === "night" && view.castle.dark) out.set(key(tile), new THREE.Color(NIGHT_DARK));
  return out;
}

export const tileKey = key;
