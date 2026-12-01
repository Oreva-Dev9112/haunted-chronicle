import { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { VillageViewModel } from "@core/view";
import { tileToWorld } from "./tiles";
import { HEAL_SECONDS, HEAL_SECONDS_REDUCED, detectHeals, healEnvelope } from "./transitions";

const GREEN = "#7dffa0";

interface Heal {
  id: number;
  x: number;
  z: number;
}

function HealMarker({ heal, reducedMotion, onDone }: { heal: Heal; reducedMotion: boolean; onDone: (id: number) => void }) {
  const group = useRef<THREE.Group>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  const start = useRef<number | null>(null);
  const duration = reducedMotion ? HEAL_SECONDS_REDUCED : HEAL_SECONDS;
  useFrame((st) => {
    if (start.current === null) start.current = st.clock.elapsedTime;
    const age = st.clock.elapsedTime - start.current;
    if (age >= duration) {
      onDone(heal.id);
      return;
    }
    const e = healEnvelope(age, duration);
    if (mat.current) mat.current.opacity = e * (reducedMotion ? 0.35 : 0.6);
    // Reduced motion: colour fade only, no movement or scaling.
    if (group.current && !reducedMotion) {
      const t = age / duration;
      group.current.position.y = 0.2 + t * 2;
      const s = 0.6 + t * 0.9;
      group.current.scale.set(s, 1, s);
    }
  });
  return (
    <group ref={group} position={[heal.x, reducedMotion ? 0.6 : 0.2, heal.z]} name="heal-effect">
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        {reducedMotion ? <circleGeometry args={[1.2, 24]} /> : <ringGeometry args={[0.7, 1, 32]} />}
        <meshBasicMaterial ref={mat} color={GREEN} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} side={THREE.DoubleSide} forceSinglePass />
      </mesh>
    </group>
  );
}

/**
 * Heal animation on Sick-to-healthy transitions in the Cursed view only. Compares the previous
 * and current VillageViewModel; the Cozy view never produces a heal. Reduced motion swaps the
 * rising ring for a slow, non-flashing colour fade.
 */
export function HealEffect({ view, reducedMotion }: { view: VillageViewModel; reducedMotion: boolean }) {
  const prev = useRef<VillageViewModel | null>(null);
  const nextId = useRef(0);
  const [heals, setHeals] = useState<Heal[]>([]);
  useEffect(() => {
    const paths = detectHeals(prev.current, view);
    prev.current = view;
    if (paths.length === 0) return;
    const byPath = new Map(view.citizens.map((c) => [c.path, c.tile]));
    const added: Heal[] = [];
    for (const p of paths) {
      const tile = byPath.get(p);
      if (!tile) continue;
      const [x, z] = tileToWorld(tile);
      added.push({ id: nextId.current++, x, z });
    }
    setHeals((h) => [...h, ...added]);
  }, [view]);
  const done = (id: number) => setHeals((h) => h.filter((x) => x.id !== id));
  return (
    <group name="heal-effects">
      {heals.map((h) => (
        <HealMarker key={h.id} heal={h} reducedMotion={reducedMotion} onDone={done} />
      ))}
    </group>
  );
}
