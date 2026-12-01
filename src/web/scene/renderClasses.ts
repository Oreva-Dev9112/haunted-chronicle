// Draw-call classes for the passes that swap in one shared material (the shadow depth pass and the SSAO normal
// pass). Three keeps a single cache entry per material, and an instanced mesh, a plain mesh and an instanced mesh
// with per-instance colours need three different programs. With one shared material every change from one kind of
// object to the next made three rebuild its program parameters and cache key (strings and objects, 25 or more
// times a frame). One material per class removes that. Pure helpers; the scene wiring is in ShadowDepthClasses.tsx.

/** 0 = plain mesh, 1 = instanced mesh, 2 = instanced mesh with per-instance colours. */
export type RenderClass = 0 | 1 | 2;
export const RENDER_CLASS_COUNT = 3;
export interface ClassifiedNode {
  isInstancedMesh?: boolean;
  instanceColor?: unknown;
}
export function renderClassOf(o: ClassifiedNode): RenderClass {
  if (!o.isInstancedMesh) return 0;
  return o.instanceColor ? 2 : 1;
}
