import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { modelFor } from "@core/kit";
import { tileHeight } from "@core/scenery";
import type { Tombstone } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { DEATH, MAX_SEQUENCES, REVIVAL, deathSequence, detectDeaths, detectRevivals, newDeathPose, newRevivalPose, revivalSequence } from "./death";
import { Graveyard, type StoneSeqs } from "./Graveyard";
import { GhostLayer } from "./GhostLayer";
import { acquireGhost, releaseGhost, setGhost } from "./ghostPool";
import { getVillagerPositions } from "./Citizen";
import { tileToWorld } from "./tiles";
import { houseNightTints, tileKey } from "./tint";
import { quantiseDawn } from "../state/dawn";
import { getDawn } from "../state/dawnStore";
import { emitBell, getDyingHouses, houseRises, houseSinks, setDyingHouses, type DyingHouse } from "../state/deathStore";

/** A ghost of a death (its house sinks in Houses, see deathStore) or of a revival (it comes home to a house that rises there). */
export interface SeqItem {
  id: number;
  kind: "death" | "revival";
  path: string;
  startMs: number;
  /** The house's place. */
  x: number;
  y: number;
  z: number;
  /** Where the ghost of a death starts: where the citizen stood. */
  gx: number;
  gz: number;
  /** Ghost pool slot (-1: the pool was full, no ghost). */
  slot: number;
}

/** Height of a ghost, the ghost's rise is measured in house heights of about this size (kit houses are 0.93 to 1.28). */
const GHOST_SIZE = 0.95;
const HOUSE_H = 1.0;
/** Most bells tolled for one batch of deaths (a deleted folder is not 40 bells). */
const MAX_BELLS = 3;

const deathPose = newDeathPose();
const revivalPose = newRevivalPose();

/** One frame of the ghosts of every running sequence. Allocation-free. */
function stepGhosts(items: readonly SeqItem[], nowMs: number): void {
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.slot < 0) continue;
    const age = nowMs - it.startMs;
    if (it.kind === "death") {
      deathSequence(age, false, deathPose);
      setGhost(it.slot, it.gx, it.y + 0.05 + deathPose.ghostY * HOUSE_H, it.gz, GHOST_SIZE, deathPose.ghostAlpha);
    } else {
      revivalSequence(age, false, revivalPose);
      setGhost(it.slot, it.x, it.y + 0.05 + revivalPose.ghostY * HOUSE_H, it.z, GHOST_SIZE, revivalPose.ghostAlpha);
    }
  }
}

/**
 * Death and revival of files, the whole scene (task 23.26; the sinking and rising houses are drawn by Houses). Compares the previous and the current Cursed view (never the
 * first view, a Preview switch or the JINX swap): a new tombstone makes the citizen a ghost that rises, the house sink and
 * the stone rise with its candles; a tombstone that goes away because the file came back sinks, the ghost comes home and
 * the house rises. Reduced motion shows the end states at once. Sequences run on the scene clock; nothing is saved.
 */
export function DeathScene({ view, reducedMotion, fitDistance = 0 }: { view: VillageViewModel; reducedMotion: boolean; fitDistance?: number }) {
  const clock = useThree((st) => st.clock);
  const prev = useRef<VillageViewModel | null>(null);
  const [items, setItems] = useState<SeqItem[]>([]);
  const [leaving, setLeaving] = useState<Tombstone[]>([]);
  const seqs = useMemo<StoneSeqs>(() => new Map(), []);
  const nextId = useRef(0);
  const itemsRef = useRef<SeqItem[]>([]);
  itemsRef.current = items;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    const deaths = detectDeaths(before, view);
    const revivals = detectRevivals(before, view);
    if (deaths.length === 0 && revivals.length === 0) return;
    // The bell tolls at the start of a death, whatever the motion setting (it is sound, and the sound is off unless asked for).
    for (let i = 0; i < Math.min(deaths.length, MAX_BELLS); i++) emitBell(i * 1.5);
    if (reducedMotion || !before) return;
    const now = clock.elapsedTime * 1000;
    let room = MAX_SEQUENCES - itemsRef.current.length;
    const added: SeqItem[] = [];
    const sinking: DyingHouse[] = [];
    const leavingAdded: Tombstone[] = [];
    const tints = deaths.length > 0 ? houseNightTints(before, quantiseDawn(getDawn())) : null;
    const walkers = getVillagerPositions();
    for (const d of deaths) {
      if (!d.citizen || room <= 0) continue;
      room--;
      const [x, z] = tileToWorld(d.citizen.tile);
      const w = walkers.paths.indexOf(d.path);
      const standing = w >= 0 && walkers.visible[w] === 1;
      const byDistrict = before.citizens.filter((c) => c.districtId === d.citizen!.districtId).map((c) => ({ path: c.path, seed: c.seed }));
      const tint = tints?.get(tileKey(d.citizen.tile));
      sinking.push({ path: d.path, tile: d.citizen.tile, model: modelFor(d.citizen.districtId, d.citizen, byDistrict), color: tint ? [tint.r, tint.g, tint.b] : [1, 1, 1] });
      houseSinks.set(d.path, now);
      added.push({
        id: nextId.current++,
        kind: "death",
        path: d.path,
        startMs: now,
        x,
        y: tileHeight(d.citizen.tile),
        z,
        gx: standing ? walkers.x[w]! : x,
        gz: standing ? walkers.z[w]! : z + 0.5,
        slot: acquireGhost(),
      });
      seqs.set(d.path, { mode: 1, startMs: now });
    }
    for (const r of revivals) {
      if (room <= 0) continue;
      room--;
      const [x, z] = tileToWorld(r.citizen.tile);
      added.push({ id: nextId.current++, kind: "revival", path: r.path, startMs: now, x, y: tileHeight(r.citizen.tile), z, gx: x, gz: z, slot: acquireGhost() });
      seqs.set(r.path, { mode: 2, startMs: now });
      houseRises.set(r.path, now);
      leavingAdded.push(r.tombstone);
    }
    if (added.length === 0) return;
    if (sinking.length > 0) setDyingHouses([...getDyingHouses(), ...sinking]);
    setItems((cur) => [...cur, ...added]);
    if (leavingAdded.length > 0) setLeaving((cur) => [...cur, ...leavingAdded]);
    const ids = new Set(added.map((a) => a.id));
    const revived = new Set(leavingAdded.map((t) => t.path));
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      for (const a of added) {
        releaseGhost(a.slot);
        if (a.kind === "revival") {
          seqs.delete(a.path);
          houseRises.delete(a.path);
        } else houseSinks.delete(a.path);
      }
      if (sinking.length > 0) {
        const gone = new Set(sinking.map((x) => x.path));
        setDyingHouses(getDyingHouses().filter((x) => !gone.has(x.path)));
      }
      setItems((cur) => cur.filter((x) => !ids.has(x.id)));
      setLeaving((cur) => cur.filter((t) => !revived.has(t.path)));
    }, Math.max(DEATH.totalMs, REVIVAL.totalMs) + 250);
    timers.current.add(timer);
  }, [view, reducedMotion, clock, seqs]);

  // Teardown: nothing keeps running or stays hidden.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending) clearTimeout(t);
      pending.clear();
      for (const it of itemsRef.current) releaseGhost(it.slot);
      houseRises.clear();
      houseSinks.clear();
      setDyingHouses([]);
      seqs.clear();
    };
  }, [seqs]);

  // Reduced motion: whatever was running stops and every end state shows at once.
  useLayoutEffect(() => {
    if (!reducedMotion) return;
    for (const it of itemsRef.current) releaseGhost(it.slot);
    houseRises.clear();
    houseSinks.clear();
    setDyingHouses([]);
    seqs.clear();
    setItems([]);
    setLeaving([]);
  }, [reducedMotion, seqs]);

  useFrame(({ clock: c }) => {
    stepGhosts(itemsRef.current, c.elapsedTime * 1000);
  });

  return (
    <group name="death-scene">
      <Graveyard view={view} leaving={leaving} seqs={seqs} reducedMotion={reducedMotion} fitDistance={fitDistance} />
      <GhostLayer reducedMotion={reducedMotion} />
    </group>
  );
}
