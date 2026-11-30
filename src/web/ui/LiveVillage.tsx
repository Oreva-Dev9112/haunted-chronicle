import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { FinishButton } from "./FinishButton";
import { VillageApp } from "./VillageApp";

export interface LiveVillageProps {
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  canFinish: boolean;
}

/** The live village composition used by `main.tsx`. */
export function LiveVillage({ views, phase, jinxSeq, finished, canFinish }: LiveVillageProps) {
  return (
    <VillageApp views={views} phase={phase} jinxSeq={jinxSeq} finished={finished}>
      <FinishButton canFinish={canFinish} phase={phase} finished={finished} />
    </VillageApp>
  );
}
