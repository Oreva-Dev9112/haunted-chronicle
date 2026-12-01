// Task 23.20: all faces share one atlas texture with four expression cells.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Expression } from "@core/view";
import { ATLAS_CELL_UV, ATLAS_GRID, FACE_ATLAS_PX, FACE_CELL_PX, FACE_EXPRESSIONS, atlasUv, cellPixelOrigin, cellUvOffset, expressionCell, fillUvOffsets } from "../../src/web/scene/faceAtlas";
import { FACE_LAYOUT } from "../../src/web/scene/faceLayout";
import { FACE_TEXTURE_LIMIT } from "../../src/web/scene/Citizen";

describe("face atlas layout", () => {
  it("has four expression cells on a 2 x 2 grid of 256 px cells", () => {
    expect(FACE_EXPRESSIONS).toHaveLength(4);
    expect(FACE_TEXTURE_LIMIT).toBe(4);
    expect(new Set(FACE_EXPRESSIONS.map(expressionCell)).size).toBe(4);
    expect(ATLAS_GRID).toBe(2);
    expect(FACE_CELL_PX).toBe(256);
    expect(FACE_ATLAS_PX).toBe(512);
  });
  it("UV offsets are in range and aligned to cell edges", () => {
    for (const e of FACE_EXPRESSIONS) {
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
    for (const e of FACE_EXPRESSIONS) {
      const px = cellPixelOrigin(e);
      const uv = cellUvOffset(e, { u: 0, v: 0 });
      expect(uv.u).toBeCloseTo(px.x / FACE_ATLAS_PX, 9);
      // v runs up, the canvas runs down: the cell's lower edge is canvas y + cell height.
      expect(uv.v).toBeCloseTo(1 - (px.y + FACE_CELL_PX) / FACE_ATLAS_PX, 9);
    }
  });
  it("a face mark lands on the same texel as in the old per-expression texture", () => {
    // Old texture: canvas pixel (0.5 + x) * 256 from the left and (0.5 - y) * 256 from the top, for patch point (x, y).
    for (const e of FACE_EXPRESSIONS) {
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
