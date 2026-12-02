// Tasks 23.20 and 28.2: all faces share one atlas texture: three open expression cells and three closed-eye cells.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Expression } from "@core/view";
import { ATLAS_CELL_UV, ATLAS_GRID, FACE_ATLAS_PX, FACE_CELLS, FACE_CELL_PX, FACE_EXPRESSIONS, atlasUv, cellPixelOrigin, cellUvOffset, closedCell, expressionCell, fillUvOffsets } from "../../src/web/scene/faceAtlas";
import { FACE_LAYOUT } from "../../src/web/scene/faceLayout";
import { FACE_TEXTURE_LIMIT } from "../../src/web/scene/Citizen";

describe("face atlas layout", () => {
  it("has six cells (three open, three closed) on a 3 x 3 grid of 256 px cells", () => {
    // Pins changed on purpose (task 28.2): ATLAS_GRID 2 -> 3, FACE_ATLAS_PX 512 -> 768, FACE_TEXTURE_LIMIT 4 -> 6, FACE_EXPRESSIONS 4 -> 3 (praying cell reused).
    expect(FACE_EXPRESSIONS).toHaveLength(3);
    expect(FACE_CELLS).toHaveLength(6);
    expect(FACE_TEXTURE_LIMIT).toBe(6);
    expect(new Set(FACE_CELLS.map(expressionCell)).size).toBe(6);
    expect(ATLAS_GRID).toBe(3);
    expect(FACE_CELLS.length).toBeLessThanOrEqual(ATLAS_GRID * ATLAS_GRID);
    expect(FACE_CELL_PX).toBe(256);
    expect(FACE_ATLAS_PX).toBe(768);
  });
  it("each mood has an open and a distinct closed cell, with cell-aligned UV offsets in range", () => {
    const pairs = [["happy", "happyClosed"], ["scared", "scaredClosed"], ["sick", "sickClosed"]] as const;
    for (const [open, closed] of pairs) {
      expect(closedCell(open)).toBe(closed);
      const a = cellUvOffset(open, { u: 0, v: 0 });
      const b = cellUvOffset(closed, { u: 0, v: 0 });
      expect(a.u !== b.u || a.v !== b.v).toBe(true);
    }
    for (const e of FACE_CELLS) {
      const o = cellUvOffset(e, { u: 0, v: 0 });
      expect(o.u).toBeGreaterThanOrEqual(0);
      expect(o.v).toBeGreaterThanOrEqual(0);
      expect(o.u + ATLAS_CELL_UV).toBeLessThanOrEqual(1 + 1e-9);
      expect(o.v + ATLAS_CELL_UV).toBeLessThanOrEqual(1 + 1e-9);
      expect(o.u / ATLAS_CELL_UV).toBeCloseTo(Math.round(o.u / ATLAS_CELL_UV), 9);
    }
    // Cell offsets, old -> new: happy (0, .5) -> (0, 2/3); scared (.5, .5) -> (1/3, 2/3); sick (0, 0) -> (2/3, 2/3).
    expect(cellUvOffset("happy", { u: 0, v: 0 })).toEqual({ u: 0, v: 1 - ATLAS_CELL_UV });
    expect(cellUvOffset("scared", { u: 0, v: 0 }).u).toBeCloseTo(1 / 3, 9);
    expect(cellUvOffset("sick", { u: 0, v: 0 }).u).toBeCloseTo(2 / 3, 9);
  });
  it("UV offsets are in range and aligned to cell edges", () => {
    for (const e of FACE_CELLS) {
      const o = cellUvOffset(e, { u: 0, v: 0 });
      expect(o.u).toBeGreaterThanOrEqual(0);
      expect(o.v).toBeGreaterThanOrEqual(0);
      expect(o.u + ATLAS_CELL_UV).toBeLessThanOrEqual(1);
      expect(o.v + ATLAS_CELL_UV).toBeLessThanOrEqual(1);
      expect(o.u / ATLAS_CELL_UV).toBeCloseTo(Math.round(o.u / ATLAS_CELL_UV), 9);
      expect(o.v / ATLAS_CELL_UV).toBeCloseTo(Math.round(o.v / ATLAS_CELL_UV), 9);
    }
  });
  it("a cell's UV matches its pixel cell in the (flipped) canvas texture", () => {
    for (const e of FACE_CELLS) {
      const px = cellPixelOrigin(e);
      const uv = cellUvOffset(e, { u: 0, v: 0 });
      expect(uv.u).toBeCloseTo(px.x / FACE_ATLAS_PX, 9);
      // v runs up, the canvas runs down: the cell's lower edge is canvas y + cell height.
      expect(uv.v).toBeCloseTo(1 - (px.y + FACE_CELL_PX) / FACE_ATLAS_PX, 9);
    }
  });
  it("a face mark lands on the same texel as in the old per-expression texture", () => {
    // Old texture: canvas pixel (0.5 + x) * 256 from the left and (0.5 - y) * 256 from the top, for patch point (x, y).
    for (const e of FACE_CELLS) {
      for (const [x, y] of [[-FACE_LAYOUT.eyeX, FACE_LAYOUT.eyeY], [FACE_LAYOUT.eyeX, FACE_LAYOUT.eyeY], [0, FACE_LAYOUT.mouthY], [FACE_LAYOUT.cheekX, FACE_LAYOUT.cheekY]] as const) {
        const uv = atlasUv(e, x, y, { u: 0, v: 0 });
        const o = cellPixelOrigin(e);
        const atlasPxX = uv.u * FACE_ATLAS_PX;
        const atlasPxY = (1 - uv.v) * FACE_ATLAS_PX;
        expect(atlasPxX - o.x).toBeCloseTo((0.5 + x) * FACE_CELL_PX, 6);
        expect(atlasPxY - o.y).toBeCloseTo((0.5 - y) * FACE_CELL_PX, 6);
      }
    }
  });
  it("marks stay inside their cell (no bleed into the neighbour)", () => {
    const reach = Math.max(FACE_LAYOUT.cheekX + FACE_LAYOUT.cheekRadius, FACE_LAYOUT.eyeX + FACE_LAYOUT.eyeRadius * 1.2 + 0.05);
    expect(reach).toBeLessThan(0.5);
  });
  it("fills one offset pair per citizen, matching each expression's cell", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom<Expression>(...FACE_EXPRESSIONS), { maxLength: 300 }), (list) => {
        const out = new Float32Array(list.length * 2);
        fillUvOffsets(list, out);
        list.forEach((e, i) => {
          const o = cellUvOffset(e, { u: 0, v: 0 });
          expect(out[i * 2]).toBeCloseTo(o.u, 6);
          expect(out[i * 2 + 1]).toBeCloseTo(o.v, 6);
        });
        expect(out.length).toBe(list.length * 2);
      }),
      { numRuns: 100 },
    );
  });
});
