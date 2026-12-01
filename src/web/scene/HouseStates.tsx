import { useMemo } from "react";
import { KIT } from "@core/kit";
import type { HouseState, VillageViewModel } from "@core/view";
import type { Tile } from "@core/types";
import { ModelGroup, useFreedSettle, type SettleOwner } from "./Houses";
import { useKit } from "./kit";
import { houseNightTints } from "./tint";
import { quantiseDawn } from "../state/dawn";
import { useDawnSelector } from "../state/dawnStore";

/** Pure: kit model index for a non-normal house state, or null for "normal". */
export function modelForHouseState(state: HouseState, seed: number): number | null {
  switch (state) {
    case "scaffold":
      return KIT.SCAFFOLDING;
    case "halfBuilt":
      return seed % 2 === 0 ? KIT.HALF_BUILT_A : KIT.HALF_BUILT_B;
    case "broken":
      return KIT.DESTROYED;
    default:
      return null;
  }
}

/** Pure: kit index -> tiles for every Citizen whose house is not normal. */
export function buildHouseStateGroups(view: Pick<VillageViewModel, "citizens">): Map<number, Tile[]> {
  const groups = new Map<number, Tile[]>();
  for (const c of view.citizens) {
    const model = modelForHouseState(c.houseState ?? "normal", c.seed);
    if (model === null) continue;
    const list = groups.get(model) ?? [];
    list.push(c.tile);
    groups.set(model, list);
  }
  return groups;
}

/** Scaffolding, half-built and destroyed houses. Reads only the VillageViewModel. */
export function HouseStates({ view }: { view: VillageViewModel }) {
  const kit = useKit();
  const groups = useMemo(() => buildHouseStateGroups(view), [view.citizens]);
  const starts = useFreedSettle(view);
  // Settle owners in the same order as buildHouseStateGroups lists the tiles.
  const settles = useMemo(() => {
    const owners = new Map<number, SettleOwner[]>();
    for (const c of view.citizens) {
      const model = modelForHouseState(c.houseState ?? "normal", c.seed);
      if (model === null) continue;
      const list = owners.get(model) ?? [];
      list.push({ districtId: c.districtId, seed: c.seed });
      owners.set(model, list);
    }
    return new Map([...owners].map(([model, list]) => [model, { starts, owners: list }]));
  }, [view.citizens, starts]);
  const dawn = useDawnSelector(quantiseDawn);
  const tints = useMemo(() => houseNightTints(view, dawn), [view.ambience, view.districts, view.citizens, dawn]);
  return (
    <group name="house-states">
      {[...groups].map(([model, tiles]) => (
        <ModelGroup key={model} kit={kit} model={model} tiles={tiles} tints={tints.size > 0 ? tints : undefined} settle={settles.get(model)} />
      ))}
    </group>
  );
}
