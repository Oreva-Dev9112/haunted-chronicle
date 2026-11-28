import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface KitPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export type Kit = { parts(index: number): KitPart[] } | "failed" | null;

export const KIT_URL = "/models/kit.glb";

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
