import type { SceneKitStatus } from "../scene/kit";

export interface LoadingPresentation {
  visible: boolean;
  message: string | null;
  sceneOpacity: 0 | 1;
  transitionMs: number;
}

/** Opaque until every required model is ready. Errors stay opaque rather than exposing placeholders. */
export function loadingPresentation(status: SceneKitStatus, reducedMotion: boolean): LoadingPresentation {
  if (status === "ready") return { visible: false, message: null, sceneOpacity: 1, transitionMs: reducedMotion ? 0 : 450 };
  return {
    visible: true,
    message: status === "error" ? "The village could not wake." : "The village is waking…",
    sceneOpacity: 0,
    transitionMs: reducedMotion ? 0 : 450,
  };
}
