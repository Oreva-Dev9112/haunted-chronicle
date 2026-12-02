import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../assets";

export interface KitPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export type Kit = { parts(index: number): KitPart[] } | "failed" | null;
export type SceneKitStatus = "loading" | "ready" | "error";

/** Models required before the scene is allowed to paint. Scene 2 is intentionally absent from the kit. */
export const REQUIRED_SCENE_MODELS = [0, 1, ...Array.from({ length: 41 }, (_, index) => index + 6)] as const;

export function sceneKitStatus(kit: Kit): SceneKitStatus {
  if (kit === null) return "loading";
  if (kit === "failed") return "error";
  return REQUIRED_SCENE_MODELS.every((index) => kit.parts(index).length > 0) ? "ready" : "error";
}

/** Follows Vite's `base`: "/" for the live Village (`/models/kit.glb`), `DEMO_BASE` (default "/") for the hosted demo. */
const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
export const KIT_URL = assetUrl("models/kit.glb", BASE_URL);

let cached: Promise<Kit> | null = null;

/** Loads the kit once. Each glTF scene is one model; its parts are baked relative to that scene. */
export function loadKit(): Promise<Kit> {
  cached ??= new GLTFLoader()
    .loadAsync(KIT_URL)
    .then((gltf): Kit => {
      const scenes = gltf.scenes;
      for (const sc of scenes) sc.updateMatrixWorld(true);
      const cache = new Map<number, KitPart[]>();
      return {
        parts(index) {
          const hit = cache.get(index);
          if (hit) return hit;
          const child = scenes[index];
          const out: KitPart[] = [];
          if (child) {
            const inv = child.matrixWorld.clone().invert();
            child.traverse((o) => {
              const mesh = o as THREE.Mesh;
              if (!mesh.isMesh) return;
              const geometry = mesh.geometry.clone();
              geometry.applyMatrix4(inv.clone().multiply(mesh.matrixWorld));
              out.push({ geometry, material: mesh.material });
            });
          }
          cache.set(index, out);
          return out;
        },
      };
    })
    .catch((): Kit => "failed");
  return cached;
}

export function useKit(): Kit {
  const [kit, setKit] = useState<Kit>(null);
  useEffect(() => {
    let live = true;
    void loadKit().then((k) => live && setKit(k));
    return () => {
      live = false;
    };
  }, []);
  return kit;
}
