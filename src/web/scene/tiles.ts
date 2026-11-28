import type { Tile } from "@core/types";

/** Circumradius of a kit tile (pointy-top). */
export const HEX_SIZE = 1.1547;

/** Axial hex tile to world x/z (pointy-top, tile width 2). */
export function tileToWorld(t: Tile): [number, number] {
  return [2 * (t.q + t.r / 2), 1.5 * HEX_SIZE * t.r];
}
