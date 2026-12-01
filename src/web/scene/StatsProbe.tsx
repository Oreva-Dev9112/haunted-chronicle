import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { countDraws, readStatsAllowed, type CountNode, type HcStats } from "../state/stats";

declare global {
  interface Window {
    __hcStats?: HcStats;
  }
}

/**
 * Localhost-only measuring aid: `window.__hcStats` (draw calls of the last whole frame including shadow
 * and post passes, a per-category breakdown, mean frame time). Renders nothing, absent in the demo build.
 */
export function StatsProbe() {
  const allowed = useMemo(readStatsAllowed, []);
  return allowed ? <Probe /> : null;
}

function Probe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const stats = useMemo<HcStats>(
    () => ({
      calls: 0,
      triangles: 0,
      frames: 0,
      pixelRatio: 1,
      lastRenders: [],
      renderCalls: () => [],
      flush: () => {},
      avgFrameMs: 0,
      breakdown: () => countDraws(scene as unknown as CountNode),
      reset: () => {
        stats.frames = 0;
        stats.avgFrameMs = 0;
      },
    }),
    [scene],
  );
  useEffect(() => {
    const previous = gl.info.autoReset;
    // The composer renders several times per frame: accumulate over the whole frame and reset it ourselves.
    gl.info.autoReset = false;
    window.__hcStats = stats;
    // Draw calls of each renderer.render call of the last frame (main, normal pass, shadow-free passes, face pass ...).
    const render = gl.render.bind(gl);
    let current: number[] = [];
    gl.render = (s, c) => {
      const before = gl.info.render.calls;
      render(s, c);
      current.push(gl.info.render.calls - before);
    };
    stats.renderCalls = () => stats.lastRenders;
    const flush = () => {
      stats.lastRenders = current;
      current = [];
    };
    stats.flush = flush;
    return () => {
      gl.render = render;
      gl.info.autoReset = previous;
      if (window.__hcStats === stats) delete window.__hcStats;
    };
  }, [gl, stats]);
  // First in the frame: read the previous frame's totals, then start counting again.
  useFrame((_, dt) => {
    stats.flush();
    stats.calls = gl.info.render.calls;
    stats.triangles = gl.info.render.triangles;
    gl.info.reset();
    stats.pixelRatio = gl.getPixelRatio();
    stats.frames += 1;
    stats.avgFrameMs += (dt * 1000 - stats.avgFrameMs) / Math.min(stats.frames, 300);
  }, -1000);
  return null;
}
