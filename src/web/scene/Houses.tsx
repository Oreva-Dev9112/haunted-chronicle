import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CASTLE_MODEL, modelFor } from "@core/kit";
import { CASTLE_TILE } from "@core/layout";
import { tileHeight } from "@core/scenery";
import type { Tile } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { useKit, type Kit, type KitPart } from "./kit";
import { tileToWorld } from "./tiles";
import { dawnTint, quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";
import { castleNightTints, houseNightTints, tileKey } from "./tint";
import { SETTLE_TOTAL_MS, detectFreedDistricts, newSettlePose, settleDelay, settleOffset, type SettlePose } from "./transitions";
import { useReducedMotion } from "../state/reducedMotion";
import { getDyingHouses, houseRises, houseSinks, subscribeDyingHouses } from "../state/deathStore";
import { HOUSE_RISE_DEPTH, houseRiseAmount, houseSinkAmount } from "./death";
import { wetMaterialFor } from "./wet";

export interface HousePlacement {
  path: string;
  tile: Tile;
}

/** Pure: kit index -> placements, for every Citizen in the view plus the Castle at the centre. */
export function buildHouseGroups(view: Pick<VillageViewModel, "citizens">): Map<number, HousePlacement[]> {
  const byDistrict = new Map<string, { path: string; seed: number }[]>();
  for (const c of view.citizens) {
    const list = byDistrict.get(c.districtId) ?? [];
    list.push({ path: c.path, seed: c.seed });
    byDistrict.set(c.districtId, list);
  }
  const groups = new Map<number, HousePlacement[]>();
  for (const c of view.citizens) {
    // Non-normal houses (scaffold, half-built, broken) are drawn by HouseStates.
    if ((c.houseState ?? "normal") !== "normal") continue;
    const model = modelFor(c.districtId, c, byDistrict.get(c.districtId) ?? []);
    const list = groups.get(model) ?? [];
    list.push({ path: c.path, tile: c.tile });
    groups.set(model, list);
  }
  return groups;
}

/** Pure: the Castle placement (always kit model 22, at the centre tile). */
export function castlePlacement(): { model: number; tile: Tile } {
  return { model: CASTLE_MODEL, tile: CASTLE_TILE };
}

const WHITE = new THREE.Color("#ffffff");
const FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  material: new THREE.MeshStandardMaterial({ color: "#c9a27a" }),
};
const CASTLE_FALLBACK: KitPart = {
  geometry: new THREE.BoxGeometry(2, 2, 2).translate(0, 1, 0),
  material: new THREE.MeshStandardMaterial({ color: "#9a8f86" }),
};

// ---- Freed settling -----------------------------------------------------------------------

/** Who owns an instance for settling: its district and its seed (for the stagger delay). */
export interface SettleOwner {
  districtId: string;
  seed: number;
  /** The file's path, for a house that rises back out of the ground when the file comes back (task 23.26). */
  path?: string;
}
/** District id -> settle start (ms on the scene clock). Empty almost always. */
export type SettleStarts = Map<string, number>;
export interface SettleSpec {
  starts: SettleStarts;
  /** Parallel to the instances. */
  owners: readonly SettleOwner[];
  /** Path -> scene-clock ms at which that house started to rise from below the ground (a revived file). Empty almost always. */
  rises?: ReadonlyMap<string, number>;
  /** Path -> scene-clock ms at which that house started to sink into the ground (a file that died). Empty almost always. */
  sinks?: ReadonlyMap<string, number>;
}
const SETTLE_GRACE_MS = 250;

/**
 * Watches the view and starts a settle for every District that became Freed in the Cursed view
 * (detectFreedDistricts: never on the first view, a Preview switch or the JINX). Entries drop out a
 * little after SETTLE_TOTAL_MS. Under reduced motion nothing starts and running settles stop.
 */
export function useFreedSettle(view: VillageViewModel): SettleStarts {
  const reduced = useReducedMotion();
  const clock = useThree((s) => s.clock);
  const prev = useRef<VillageViewModel | null>(null);
  const starts = useMemo<SettleStarts>(() => new Map(), []);
  useLayoutEffect(() => {
    if (reduced) starts.clear();
    else for (const id of detectFreedDistricts(prev.current, view)) starts.set(id, clock.elapsedTime * 1000);
    prev.current = view;
  }, [view, reduced, clock, starts]);
  useFrame(({ clock: c }) => {
    if (starts.size === 0) return;
    const now = c.elapsedTime * 1000;
    for (const [id, start] of starts) if (now - start > SETTLE_TOTAL_MS + SETTLE_GRACE_MS) starts.delete(id);
  });
  return starts;
}

export interface SettleWork {
  m: THREE.Matrix4;
  p: THREE.Vector3;
  q: THREE.Quaternion;
  s: THREE.Vector3;
  pose: SettlePose;
  /** Some instance is drawn away from its resting place. */
  displaced: boolean;
}
export const newSettleWork = (): SettleWork => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(), pose: newSettlePose(), displaced: false });

/**
 * One frame of settling for an InstancedMesh. Does nothing unless a settle runs or an instance is
 * still displaced; then rewrites only the instances of settling districts (and, once, every
 * instance back to rest when the last settle ends). `place(i, pose, work)` composes work.m.
 */
export function applySettle(mesh: THREE.InstancedMesh, spec: SettleSpec, nowMs: number, work: SettleWork, place: (i: number, pose: SettlePose, work: SettleWork) => void): void {
  const rises = spec.rises;
  const sinks = spec.sinks;
  const rising = rises !== undefined && rises.size > 0;
  const sinking = sinks !== undefined && sinks.size > 0;
  if (spec.starts.size === 0 && !work.displaced && !rising && !sinking) return;
  let displaced = false;
  const rest = work.displaced;
  for (let i = 0; i < spec.owners.length; i++) {
    const owner = spec.owners[i]!;
    const start = spec.starts.get(owner.districtId);
    const riseStart = rising && owner.path !== undefined ? rises.get(owner.path) : undefined;
    const sinkStart = sinking && owner.path !== undefined ? sinks.get(owner.path) : undefined;
    if (start === undefined && riseStart === undefined && sinkStart === undefined) {
      if (!rest) continue;
      work.pose.dy = 0;
      work.pose.scale = 1;
    } else {
      if (start !== undefined) settleOffset(nowMs - start, settleDelay(owner.seed), work.pose);
      else {
        work.pose.dy = 0;
        work.pose.scale = 1;
      }
      if (riseStart !== undefined) work.pose.dy -= HOUSE_RISE_DEPTH * (1 - houseRiseAmount(nowMs - riseStart));
      if (sinkStart !== undefined) work.pose.dy -= HOUSE_RISE_DEPTH * houseSinkAmount(nowMs - sinkStart);
      if (work.pose.dy !== 0 || work.pose.scale !== 1) displaced = true;
    }
    place(i, work.pose, work);
    mesh.setMatrixAt(i, work.m);
  }
  work.displaced = displaced;
  mesh.instanceMatrix.needsUpdate = true;
}

function ModelInstances({ part, tiles, tints, settle, wet }: { part: KitPart; tiles: Tile[]; tints?: Map<string, THREE.Color>; settle?: SettleSpec; wet?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  // Cursed only: a clone of the shared kit material (made once) that can turn glossy in the rain. Cozy keeps the original.
  const material = useMemo(() => (wet ? wetMaterialFor(part.material) : part.material), [wet, part.material]);
  const work = useMemo(newSettleWork, []);
  const bases = useMemo(() => {
    const b = new Float32Array(tiles.length * 3);
    tiles.forEach((t, i) => {
      const [x, z] = tileToWorld(t);
      b[i * 3] = x;
      b[i * 3 + 1] = tileHeight(t);
      b[i * 3 + 2] = z;
    });
    return b;
  }, [tiles]);
  const placeAt = useMemo(
    () => (i: number, pose: SettlePose, w: SettleWork) => {
      w.p.set(bases[i * 3]!, bases[i * 3 + 1]! + pose.dy, bases[i * 3 + 2]!);
      w.q.identity();
      w.s.setScalar(pose.scale);
      w.m.compose(w.p, w.q, w.s);
    },
    [bases],
  );
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh || !settle) return;
    applySettle(mesh, settle, clock.elapsedTime * 1000, work, placeAt);
  });
  useLayoutEffect(() => {
    // Every instance is written at rest below; a running settle takes over again on the next frame.
    work.displaced = false;
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    tiles.forEach((t, i) => {
      const [x, z] = tileToWorld(t);
      m.compose(new THREE.Vector3(x, tileHeight(t), z), q, s);
      mesh.setMatrixAt(i, m);
      if (tints) mesh.setColorAt(i, tints.get(tileKey(t)) ?? WHITE);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [tiles, tints]);
  // InstancedMesh capacity is fixed, so recreate when the count changes or colours switch on or off.
  return <instancedMesh key={`${tiles.length}${tints ? "c" : "n"}`} ref={ref} castShadow receiveShadow args={[part.geometry, part.material as THREE.Material, tiles.length]} material={material as THREE.Material} />;
}

function partsFor(kit: Kit, index: number, fallback: KitPart): KitPart[] {
  if (kit === null) return [];
  if (kit === "failed") return [fallback];
  const parts = kit.parts(index);
  return parts.length > 0 ? parts : [fallback];
}

/** One InstancedMesh per kit part per model index. */
export function ModelGroup({ kit, model, tiles, fallback = FALLBACK, tints, settle, wet }: { kit: Kit; model: number; tiles: Tile[]; fallback?: KitPart; tints?: Map<string, THREE.Color>; settle?: SettleSpec; wet?: boolean }) {
  if (tiles.length === 0) return null;
  return (
    <>
      {partsFor(kit, model, fallback).map((p, i) => (
        <ModelInstances key={i} part={p} tiles={tiles} tints={tints} settle={settle} wet={wet} />
      ))}
    </>
  );
}

/** Settle owners for a list of house paths (district and seed of each path's Citizen). */
export function settleOwners(view: Pick<VillageViewModel, "citizens">, paths: readonly string[]): SettleOwner[] {
  const byPath = new Map(view.citizens.map((c) => [c.path, c]));
  return paths.map((p) => {
    const c = byPath.get(p);
    return { districtId: c?.districtId ?? "", seed: c?.seed ?? 0, path: p };
  });
}

/** Houses, landmarks and the Castle. Reads only the VillageViewModel. */
export function Houses({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const base = useMemo(() => buildHouseGroups(view), [view.citizens]);
  // Houses of files that just died stay in their model's mesh at the old tile while they sink (task 23.26): no extra draw.
  const dying = useSyncExternalStore(subscribeDyingHouses, getDyingHouses, getDyingHouses);
  const groups = useMemo(() => {
    if (dying.length === 0) return base;
    const out = new Map(base);
    for (const d of dying) out.set(d.model, [...(out.get(d.model) ?? []), { path: d.path, tile: d.tile }]);
    return out;
  }, [base, dying]);
  const starts = useFreedSettle(view);
  const placed = useMemo(
    () => [...groups].map(([model, items]) => ({ model, tiles: items.map((p) => p.tile), settle: { starts, rises: houseRises, sinks: houseSinks, owners: settleOwners(view, items.map((p) => p.path)) } })),
    [groups, starts],
  );
  const wet = view.ambience === "night";
  const dawn = useDawnSelector(quantiseDawn);
  const tints = useMemo(() => {
    const t = houseNightTints(view, dawn);
    if (t.size === 0 || dying.length === 0) return t;
    const out = new Map(t);
    for (const d of dying) out.set(tileKey(d.tile), new THREE.Color(d.color[0], d.color[1], d.color[2]));
    return out;
  }, [view.ambience, view.districts, view.citizens, dawn, dying]);
  const tintsOrUndefined = tints.size > 0 ? tints : undefined;
  const castle = castlePlacement();
  const castleTiles = useMemo(() => [castle.tile], [castle.tile]);
  const castleTints = useMemo(() => {
    const t = castleNightTints(view, castle.tile, dawn);
    return t.size > 0 ? t : undefined;
  }, [view.ambience, view.castle, castle.tile, dawn]);
  return (
    <group name="houses">
      <ModelGroup kit={kit} model={castle.model} tiles={castleTiles} fallback={CASTLE_FALLBACK} tints={castleTints} wet={wet} />
      {placed.map(({ model, tiles, settle }) => (
        <ModelGroup key={model} kit={kit} model={model} tiles={tiles} tints={tintsOrUndefined} settle={settle} wet={wet} />
      ))}
    </group>
  );
}
