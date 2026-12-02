// Pure layout of the one face atlas (task 23.20, 28.2). The three open expressions and their three closed-eye
// cells share one texture, a 3 x 3 grid of square cells (six used); every face is one instance of one InstancedMesh and picks its cell with a per-instance UV
// offset. Inside a cell the marks use the same patch-space layout (FACE_LAYOUT) as the old per-expression
// textures, so a face looks the same. No three or React imports.
import type { Expression } from "@core/view";

/** The expressions that are drawn (open eyes). `praying` is never shown (citizenExpression maps it to scared), so it has no cell. */
export const FACE_EXPRESSIONS: readonly Expression[] = ["happy", "scared", "sick"];
/** A cell of the atlas: an open expression, or the same face with its eyes closed (happy: curved lines, scared: squeezed shut, sick: fully closed). */
export type FaceCell = "happy" | "scared" | "sick" | "happyClosed" | "scaredClosed" | "sickClosed";
/** The six cells in order (row by row from the top left). The old praying cell is now the happy closed cell's slot. */
export const FACE_CELLS: readonly FaceCell[] = ["happy", "scared", "sick", "happyClosed", "scaredClosed", "sickClosed"];
/** Cells per row and column. */
export const ATLAS_GRID = 3;
/** Pixels of one cell (the old per-expression texture size). */
export const FACE_CELL_PX = 256;
/** Pixels of the whole atlas. */
export const FACE_ATLAS_PX = FACE_CELL_PX * ATLAS_GRID;
/** Share of the atlas one cell spans, in UV. */
export const ATLAS_CELL_UV = 1 / ATLAS_GRID;

/** Cell index of an expression or cell name (0..5; an unknown name such as praying gets the happy cell). */
export function expressionCell(expression: Expression | FaceCell): number {
  const i = FACE_CELLS.indexOf(expression as FaceCell);
  return i < 0 ? 0 : i;
}

/** The closed-eye cell of an expression (praying counts as happy). */
export function closedCell(expression: Expression | FaceCell): FaceCell {
  return expression === "scared" || expression === "scaredClosed" ? "scaredClosed" : expression === "sick" || expression === "sickClosed" ? "sickClosed" : "happyClosed";
}

/** Top-left pixel of an expression's cell in the atlas canvas (y down). */
export function cellPixelOrigin(expression: Expression | FaceCell): { x: number; y: number } {
  const c = expressionCell(expression);
  return { x: (c % ATLAS_GRID) * FACE_CELL_PX, y: Math.floor(c / ATLAS_GRID) * FACE_CELL_PX };
}

/**
 * UV offset of an expression's cell: the lower-left corner of the cell in texture space (v up; a canvas
 * texture is flipped, so the top row has the larger v). The shader maps a patch uv (0..1) to
 * `uv * ATLAS_CELL_UV + offset`.
 */
export function cellUvOffset(expression: Expression | FaceCell, out: { u: number; v: number }): { u: number; v: number } {
  const c = expressionCell(expression);
  out.u = (c % ATLAS_GRID) * ATLAS_CELL_UV;
  out.v = 1 - (Math.floor(c / ATLAS_GRID) + 1) * ATLAS_CELL_UV;
  return out;
}

const scratch = { u: 0, v: 0 };

/** Writes the per-instance UV offsets (two floats per citizen) for `expressions` into `out`. Allocation-free. */
export function fillUvOffsets(expressions: ArrayLike<Expression>, out: Float32Array): Float32Array {
  for (let i = 0; i < expressions.length; i++) {
    cellUvOffset(expressions[i]!, scratch);
    out[i * 2] = scratch.u;
    out[i * 2 + 1] = scratch.v;
  }
  return out;
}

/** Where a patch point (x, y in -0.5..0.5, y up) lands in atlas UV for an expression: the same texel as the old texture's. */
export function atlasUv(expression: Expression | FaceCell, patchX: number, patchY: number, out: { u: number; v: number }): { u: number; v: number } {
  cellUvOffset(expression, out);
  out.u += (0.5 + patchX) * ATLAS_CELL_UV;
  out.v += (0.5 + patchY) * ATLAS_CELL_UV;
  return out;
}
