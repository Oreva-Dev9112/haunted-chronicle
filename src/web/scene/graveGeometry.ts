// Shapes of the graveyard (task 23.26): the stone (a rounded-top slab on a small mound; a dead file's headstone and a secret
// grave's cracked stone share it, only the atlas cell and the size differ) and the candle with its flame. Texture coordinates
// follow one cell of the atlas (death.ts ATLAS): the front face spans the cell above its two bottom strips, every other face
// reads the plain-stone strip, and the mound the earth strip.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ATLAS } from "./death";

/** Size of a headstone: width, height to the top of the arch, thickness. */
export const STONE = { w: 0.66, h: 0.8, d: 0.16 } as const;
/**
 * Instance scales: a headstone stands about 1.3 high (a little taller than the old kit stone and as tall as a house, so it
 * reads from the default camera) and a secret grave's stone about 0.95.
 */
export const TOMB_SCALE = 1.65;
export const GRAVE_STONE_SCALE = 1.2;

/** Local v (0 at the cell bottom) where the front face starts and where the plain and earth strips sit. */
export const FRONT_V0 = (ATLAS.plainPx + ATLAS.earthPx) / ATLAS.cellH;
export const PLAIN_V = (ATLAS.earthPx + ATLAS.plainPx / 2) / ATLAS.cellH;
export const EARTH_V = ATLAS.earthPx / 2 / ATLAS.cellH;

function archShape(): THREE.Shape {
  const { w, h } = STONE;
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}
/** Writes the cell uv of a slab: front faces from their x and y, every other face the plain-stone strip. */
function uvOfSlab(g: THREE.BufferGeometry): void {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    if (nor.getZ(i) > 0.5) {
      uv[i * 2] = pos.getX(i) / STONE.w + 0.5;
      uv[i * 2 + 1] = FRONT_V0 + (pos.getY(i) / STONE.h) * (1 - FRONT_V0);
    } else {
      uv[i * 2] = 0.5;
      uv[i * 2 + 1] = PLAIN_V;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

function slab(shape: THREE.Shape): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: STONE.d, bevelEnabled: false, curveSegments: 12 });
  g.translate(0, 0, -STONE.d / 2);
  uvOfSlab(g);
  return g;
}

/** A low mound of earth in front of the stone. */
function mound(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
  g.scale(0.88, 0.2, 0.7);
  g.translate(0, -0.015, 0.16);
  const pos = g.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = 0.5;
    uv[i * 2 + 1] = EARTH_V;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

/** The candle: wax (base at y = 0) with its flame on top, in the candle's own frame. */
export const CANDLE = { r: 0.03, h: 0.11, flameW: 0.03, flameH: 0.075, scale: 0.88 } as const;
/** Where the two candles stand, beside the stone's foot on the mound, in the stone's own frame (x right, z toward the viewer). */
export const CANDLE_SPOTS: readonly (readonly [number, number, number])[] = [
  [-0.3, 0.05, 0.22],
  [0.3, 0.05, 0.22],
];

/** The stone of a dead file or a secret grave: a rounded-top slab on a small mound. Standing on y = 0, the face toward +z. */
export function stoneGeometry(): THREE.BufferGeometry {
  const g = mergeGeometries([slab(archShape()), mound()], false);
  g.computeBoundingSphere();
  return g;
}

/** Wax colour (linear): dim, so the candle reads as lit by its own flame. Flame colour: far above the bloom threshold. */
const WAX = [0.42, 0.38, 0.3] as const;
const FLAME = [4.4, 2.3, 0.7] as const;
/**
 * One candle, base at y = 0: a wax cylinder and a flame (a long drop) on top. Vertex colours carry both colours and
 * `isFlame` marks the flame, which the shader flickers and the per-instance `lit` switches on and off.
 */
export function candleGeometry(): THREE.BufferGeometry {
  const wax = new THREE.CylinderGeometry(CANDLE.r * 0.92, CANDLE.r, CANDLE.h, 8).translate(0, CANDLE.h / 2, 0).toNonIndexed();
  const flame = new THREE.SphereGeometry(CANDLE.flameW, 8, 6).scale(1, CANDLE.flameH / CANDLE.flameW, 1).translate(0, CANDLE.h + CANDLE.flameH * 0.9, 0).toNonIndexed();
  const paint = (g: THREE.BufferGeometry, rgb: readonly number[], isFlame: number): THREE.BufferGeometry => {
    const n = g.getAttribute("position").count;
    const color = new Float32Array(n * 3);
    const flag = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      color.set(rgb, i * 3);
      flag[i] = isFlame;
    }
    g.setAttribute("color", new THREE.BufferAttribute(color, 3));
    g.setAttribute("isFlame", new THREE.BufferAttribute(flag, 1));
    g.deleteAttribute("uv");
    return g;
  };
  const g = mergeGeometries([paint(wax, WAX, 0), paint(flame, FLAME, 1)], false);
  g.computeBoundingSphere();
  return g;
}
