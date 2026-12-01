import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type * as THREE from "three";
import { CASTLE_MODEL } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import type { VillageViewModel } from "@core/view";
import { useReducedMotion } from "../state/reducedMotion";
import { tileToWorld } from "./tiles";
import { useKit } from "./kit";
import { CASTLE_HEIGHT_FALLBACK, ORB_BOB, ORB_RADIUS, ORB_RING_RADIUS, ORB_RING_TUBE, orbHeightFor } from "./sceneMath";
import { ringColors } from "../state/dawn";
import { getDawn } from "../state/dawnStore";

/** Orb height when the kit is not loaded: two castle heights of the measured castle model. */
export const ORB_HEIGHT = orbHeightFor(CASTLE_HEIGHT_FALLBACK);
export { ORB_RADIUS };

/** Orb base height: two castle heights up, measured from the kit's castle model (not guessed). */
export function orbBaseHeight(kit: ReturnType<typeof useKit>): number {
  if (!kit || kit === "failed") return ORB_HEIGHT;
  let top = 0;
  for (const p of kit.parts(CASTLE_MODEL)) {
    p.geometry.computeBoundingBox();
    top = Math.max(top, p.geometry.boundingBox?.max.y ?? 0);
  }
  return orbHeightFor(top);
}

/** Eye scale-y at time t (seconds). Constant 1 under reduced motion; otherwise a short blink every ~4s. */
export function eyeOpenness(t: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  const phase = t % 4;
  return phase > 3.85 ? 0.08 : 1;
}

/** Ring emissive intensity at time t. Constant under reduced motion; otherwise pulses. */
export function ringIntensity(t: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1.4;
  return 1.4 + Math.sin(t * 2.4) * 0.8;
}

/** Dark orb with a red ring (gold once finished) and blinking eyes above the Castle; rendered only when the view's `chronicler` flag is set. */
export function ChroniclerOrb({ view, reducedMotion }: { view: VillageViewModel; reducedMotion?: boolean }) {
  const system = useReducedMotion();
  const reduced = reducedMotion ?? system;
  const kit = useKit();
  const baseHeight = useMemo(() => orbBaseHeight(kit), [kit]);
  const group = useRef<THREE.Group>(null);
  const eyeL = useRef<THREE.Mesh>(null);
  const eyeR = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (group.current) group.current.position.y = baseHeight + (reduced ? 0 : Math.sin(t * 0.8) * ORB_BOB);
    const open = eyeOpenness(t, reduced);
    if (eyeL.current) eyeL.current.scale.y = open;
    if (eyeR.current) eyeR.current.scale.y = open;
    if (ring.current) {
      ring.current.emissiveIntensity = ringIntensity(t, reduced);
      // The ring turns from red to gold at the finish.
      const c = ringColors(getDawn());
      ring.current.color.set(c.color);
      ring.current.emissive.set(c.emissive);
    }
  });

  if (!view.chronicler) return null;
  const [x, z] = tileToWorld(CASTLE_TILE);
  return (
    <group ref={group} position={[x, baseHeight, z]} name="chronicler-orb">
      <mesh>
        <sphereGeometry args={[ORB_RADIUS, 24, 18]} />
        <meshStandardMaterial color="#120a18" roughness={0.35} metalness={0.4} />
      </mesh>
      <mesh rotation={[Math.PI / 2.4, 0, 0]}>
        <torusGeometry args={[ORB_RING_RADIUS, ORB_RING_TUBE, 12, 48]} />
        <meshStandardMaterial ref={ring} color="#4a0a0a" emissive="#ff2a2a" emissiveIntensity={1.4} />
      </mesh>
      <mesh ref={eyeL} position={[-0.18, 0.08, ORB_RADIUS * 0.9]}>
        <sphereGeometry args={[0.08, 10, 8]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      <mesh ref={eyeR} position={[0.18, 0.08, ORB_RADIUS * 0.9]}>
        <sphereGeometry args={[0.08, 10, 8]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
    </group>
  );
}
