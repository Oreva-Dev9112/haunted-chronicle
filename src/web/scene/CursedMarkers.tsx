import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_TILE } from "@core/layout";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { tileToWorld } from "./tiles";
import { castleEyeOpenness } from "../state/dawn";
import { getDawn, useDawnSelector } from "../state/dawnStore";
import { useReducedMotion } from "../state/reducedMotion";
import { getStormFrame } from "../state/stormFx";

/**
 * Castle eye slits, placed from the measured castle model (22): the upper keep spans y 2.25 to 3.4
 * with its front face at z of about 0.41 to 0.46 and half width about 0.45. The slits sit on that
 * front face at window height, slightly proud of the wall so they never z-fight.
 * `glow` is the colour multiplier: well above the bloom threshold (0.85) because toneMapped is off.
 */
export const CASTLE_EYE = { y: 2.72, dx: 0.14, z: 0.5, width: 0.15, height: 0.035, depth: 0.03, tilt: 0.22, glow: 6 } as const;

/** Pure: tiles of Citizens whose yard holds a Gravestone (secret finding). Empty in the cozy view. */
export function gravestoneTiles(view: Pick<VillageViewModel, "citizens">): Tile[] {
  return view.citizens.filter((c) => c.gravestone).map((c) => c.tile);
}

/** Pure: tiles of Tombstones (deleted files). Empty in the cozy view. */
export function tombstoneTiles(view: Pick<VillageViewModel, "tombstones">): Tile[] {
  return view.tombstones.map((t) => t.tile);
}

const EYE_BASE = new THREE.Color("#ff2b1c");
const EYE_MATERIAL = new THREE.MeshBasicMaterial({ color: EYE_BASE.clone().multiplyScalar(3.5), toneMapped: false });

/** Two thin ember-red slits in the dark Castle. They breathe slowly, and stay static under reduced motion. */
function CastleEyes({ reducedMotion }: { reducedMotion: boolean }) {
  const [x, z] = tileToWorld(CASTLE_TILE);
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = group.current;
    if (g) {
      g.scale.y = castleEyeOpenness(getDawn());
      const pulse = reducedMotion ? 1 : 0.82 + Math.sin(clock.elapsedTime * 0.85) * 0.18;
      // A strike makes the eyes flare for about 300 ms (a soft swell under reduced motion, via the storm frame).
      const flare = getStormFrame().eye;
      g.scale.x = pulse * (1 + 0.2 * flare);
      EYE_MATERIAL.color.copy(EYE_BASE).multiplyScalar(3.1 + pulse * 0.7 + flare * 4.5);
    }
  });
  return (
    <group ref={group} name="castle-eyes" position={[x, CASTLE_EYE.y, z + CASTLE_EYE.z]}>
      {[-1, 1].map((s) => (
        // Slanted inward and down toward the middle, like a frown.
        <mesh key={s} position={[s * CASTLE_EYE.dx, 0, 0]} rotation={[0, 0, s * CASTLE_EYE.tilt]}>
          <boxGeometry args={[CASTLE_EYE.width, CASTLE_EYE.height, CASTLE_EYE.depth]} />
          <primitive object={EYE_MATERIAL} attach="material" />
        </mesh>
      ))}
    </group>
  );
}

/** The dark Castle's eyes. (Gravestones and Tombstones are the Graveyard, see DeathScene.) Reads only the VillageViewModel. */
export function CursedMarkers({ view }: { view: VillageViewModel }) {
  const reducedMotion = useReducedMotion();
  const eyesVisible = useDawnSelector((d) => castleEyeOpenness(d) > 0);
  return (
    <group name="cursed-markers">
      {view.castle.whiteEyes && eyesVisible && <CastleEyes reducedMotion={reducedMotion} />}
    </group>
  );
}
