// Pre-compile warm-up (task 23.20). Under the loading overlay the scene is built once for the shown view,
// once for the other view (so every cursed-only and cozy-only material, the rain, fog, splash, bolt, wisp
// and window programs, the wet and tree-sway clones, the faces and the horizon fade exist and compile with
// the lights that view really has), and once more for the shown view. Each step compiles every renderable,
// including the ones that are hidden until a storm, rain or strike shows them. Pure helpers only.

/** The warm-up never holds the overlay longer than this (ms). */
export const WARMUP_TIMEOUT_MS = 5000;
/** Frames a step lets its content mount and its effects run before compiling. */
export const WARMUP_MOUNT_FRAMES = 3;
/** Frames rendered after the compile (the composer and the face pass compile on their first render). */
export const WARMUP_AFTER_FRAMES = 2;

/** Which view each step shows: the shown one, the other one, then the shown one again. */
export type WarmStepView = "shown" | "alternate";
export const WARM_DONE = 3;

/** The views to build, in order. Without another view only the shown one is warmed. */
export function warmupSequence(hasAlternate: boolean): readonly WarmStepView[] {
  return hasAlternate ? ["shown", "alternate", "shown"] : ["shown"];
}

/** Step after `step` (0-based), or WARM_DONE past the last. */
export function nextWarmStep(step: number, hasAlternate: boolean): number {
  return step + 1 >= warmupSequence(hasAlternate).length ? WARM_DONE : step + 1;
}

/** Which view the scene renders at a step. After the sequence (or past it) it is always the shown view. */
export function warmViewFor<T>(step: number, shown: T, alternate: T | null): T {
  if (step >= WARM_DONE || alternate === null) return shown;
  return warmupSequence(true)[step] === "alternate" ? alternate : shown;
}

/** The few Object3D fields the warm-up reads. */
export interface WarmNode {
  /** Object3D name; the plan and its tests identify hidden objects by it. */
  name: string;
  visible: boolean;
  isLight?: boolean;
  children: readonly WarmNode[];
}

/**
 * Every object (not a light) that is hidden until an effect shows it: lightning bolts, rain and splash
 * meshes at zero strength, and so on. Three only compiles visible objects, so the warm-up shows them for
 * the compile call and hides them again at once.
 */
export function hiddenRenderables(root: WarmNode, out: WarmNode[] = []): WarmNode[] {
  if (!root.visible && !root.isLight) out.push(root);
  for (const c of root.children) hiddenRenderables(c, out);
  return out;
}

/** True once the warm-up must stop waiting (compile promise or frames too slow). */
export function warmupExpired(startMs: number, nowMs: number): boolean {
  return nowMs - startMs >= WARMUP_TIMEOUT_MS;
}
