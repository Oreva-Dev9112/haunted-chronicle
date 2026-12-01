import { useEffect, useMemo, useRef } from "react";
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
  // Free until read: the readout is a getter, and the first read installs the render counter. Without a reader
  // the probe does nothing per frame.
  const active = useRef(false);
  useEffect(() => {
    const previous = gl.info.autoReset;
    const render = gl.render.bind(gl);
    let current: number[] = [];
    const flush = () => {
      stats.lastRenders = current;
      current = [];
    };
    const activate = () => {
      if (active.current) return;
      active.current = true;
      // The composer renders several times per frame: accumulate over the whole frame and reset it ourselves.
      gl.info.autoReset = false;
      // Draw calls of each renderer.render call of the last frame (main, normal pass, shadow-free passes, face pass ...).
      gl.render = (s, c) => {
        const before = gl.info.render.calls;
        render(s, c);
        current.push(gl.info.render.calls - before);
      };
      stats.renderCalls = () => stats.lastRenders;
      stats.flush = flush;
    };
    Object.defineProperty(window, "__hcStats", {
      configurable: true,
      get: () => {
        activate();
        return stats;
      },
    });
    return () => {
      if (active.current) {
        gl.render = render;
        gl.info.autoReset = previous;
        active.current = false;
      }
      const d = Object.getOwnPropertyDescriptor(window, "__hcStats");
      if (d && d.get) delete window.__hcStats;
    };
  }, [gl, stats]);
  // First in the frame: read the previous frame's totals, then start counting again.
  useFrame((_, dt) => {
    if (!active.current) return;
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
