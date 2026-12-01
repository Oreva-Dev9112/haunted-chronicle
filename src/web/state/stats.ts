// Measuring aid (task 23.20): a pure draw-call counter for a scene graph, and the localhost-only
// `window.__hcStats` readout. Like `?rain=`, it is off in the hosted demo build (`__HC_DEMO__`), is never
// saved and never sent anywhere. The counter is duck-typed so tests can feed plain objects.
declare const __HC_DEMO__: boolean | undefined;

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The few Object3D fields the counter reads. */
export interface CountNode {
  name?: string;
  visible?: boolean;
  castShadow?: boolean;
  isMesh?: boolean;
  isPoints?: boolean;
  isLine?: boolean;
  isSprite?: boolean;
  isLight?: boolean;
  isInstancedMesh?: boolean;
  count?: number;
  geometry?: { groups?: readonly unknown[] };
  material?: unknown;
  children?: readonly CountNode[];
}

export interface DrawCounts {
  /** Draw calls of the main render, per category. */
  main: Record<string, number>;
  /** Extra draw calls of the shadow-map passes, per category. */
  shadow: Record<string, number>;
  mainTotal: number;
  shadowTotal: number;
  /** Shadow-casting light passes (a point light is six). */
  shadowPasses: number;
}

function drawsOf(n: CountNode): number {
  if (!(n.isMesh || n.isPoints || n.isLine || n.isSprite)) return 0;
  if (n.isInstancedMesh && (n.count ?? 0) <= 0) return 0;
  if (Array.isArray(n.material)) return n.geometry?.groups?.length ?? 0;
  return n.material ? 1 : 0;
}

/**
 * Counts the draw calls a scene graph asks for: one per visible renderable (one per material group
 * for a multi-material mesh), and the shadow casters again for every shadow-casting light pass.
 * Category = the name of the nearest named ancestor of each renderable (or its own name).
 */
export function countDraws(root: CountNode): DrawCounts {
  const out: DrawCounts = { main: {}, shadow: {}, mainTotal: 0, shadowTotal: 0, shadowPasses: 0 };
  const walk = (n: CountNode, category: string): void => {
    if (n.visible === false) return;
    const cat = n.name ? n.name : category;
    if (n.isLight && n.castShadow) out.shadowPasses += 1;
    const d = drawsOf(n);
    if (d > 0) {
      out.main[cat] = (out.main[cat] ?? 0) + d;
      out.mainTotal += d;
    }
    for (const c of n.children ?? []) walk(c, cat);
  };
  walk(root, "unnamed");
  const walkShadow = (n: CountNode, category: string): void => {
    if (n.visible === false) return;
    const cat = n.name ? n.name : category;
    const d = n.castShadow && !n.isLight ? drawsOf(n) : 0;
    if (d > 0) {
      out.shadow[cat] = (out.shadow[cat] ?? 0) + d * Math.max(out.shadowPasses, 1);
      out.shadowTotal += d * Math.max(out.shadowPasses, 1);
    }
    for (const c of n.children ?? []) walkShadow(c, cat);
  };
  walkShadow(root, "unnamed");
  return out;
}

/** True where the readout may exist: localhost, never in the demo build. Pure given its arguments. */
export function statsAllowed(hostname: string, demo: boolean): boolean {
  return !demo && LOCAL_HOSTS.has(hostname);
}

export function readStatsAllowed(): boolean {
  if (typeof __HC_DEMO__ !== "undefined" && __HC_DEMO__) return false;
  if (typeof location === "undefined") return false;
  return statsAllowed(location.hostname, false);
}

export interface HcStats {
  /** Draw calls of the last whole frame (main, shadow and post passes). */
  calls: number;
  triangles: number;
  frames: number;
  /** Canvas pixel ratio (task 23.20: capped by tier). */
  pixelRatio: number;
  /** Draw calls of each renderer.render call in the last frame. */
  lastRenders: number[];
  renderCalls: () => number[];
  flush: () => void;
  /** Mean time between frames in ms since the last reset. */
  avgFrameMs: number;
  breakdown: () => DrawCounts;
  reset: () => void;
}
