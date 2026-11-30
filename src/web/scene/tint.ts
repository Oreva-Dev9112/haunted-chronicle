import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { dawnTint } from "../state/dawn";

/** Night ground and scenery tint from the prototype's material variants (Big3.tsx). */
export const NIGHT_DARK = "#475650";
/**
 * Night house tints (multiplied into the kit colours): dark, lit (freed) and sick. Light, cool and
 * desaturated so roofs keep a recognisable colour under the moonlight instead of going black.
 */
export const NIGHT_HOUSE_DARK = "#8e9ca6";
export const NIGHT_HOUSE_LIT = "#b9b49c";
export const NIGHT_HOUSE_SICK = "#a88482";

const key = (t: { q: number; r: number }): string => `${t.q},${t.r}`;

/**
 * Instance tint per district id at night, from the view model only. Freed districts are lit,
 * sick ones red, everything else dark. Empty at day: nothing is tinted by state.
 */
export function districtNightTints(view: Pick<VillageViewModel, "ambience" | "districts">, dawn = 0): Map<string, THREE.Color> {
  const out = new Map<string, THREE.Color>();
  if (view.ambience !== "night") return out;
  for (const d of view.districts) {
    out.set(d.id, new THREE.Color(dawnTint(d.decor !== null ? NIGHT_HOUSE_LIT : d.redGlow ? NIGHT_HOUSE_SICK : NIGHT_HOUSE_DARK, dawn)));
  }
  return out;
}

/** Tint for each house tile ("q,r") at night. Empty at day. */
export function houseNightTints(view: Pick<VillageViewModel, "ambience" | "districts" | "citizens">, dawn = 0): Map<string, THREE.Color> {
  const byDistrict = districtNightTints(view, dawn);
  const out = new Map<string, THREE.Color>();
  if (byDistrict.size === 0) return out;
  const dark = new THREE.Color(dawnTint(NIGHT_HOUSE_DARK, dawn));
  const sick = new THREE.Color(dawnTint(NIGHT_HOUSE_SICK, dawn));
  for (const c of view.citizens) out.set(key(c.tile), c.redTint ? sick : (byDistrict.get(c.districtId) ?? dark));
  return out;
}

/** Castle tint at night: dark when the view says so, otherwise none. Empty map means no tint. */
export function castleNightTints(view: Pick<VillageViewModel, "ambience" | "castle">, tile: { q: number; r: number }, dawn = 0): Map<string, THREE.Color> {
  const out = new Map<string, THREE.Color>();
  if (view.ambience === "night" && view.castle.dark) out.set(key(tile), new THREE.Color(dawnTint(NIGHT_HOUSE_DARK, dawn)));
  return out;
}

export const tileKey = key;
