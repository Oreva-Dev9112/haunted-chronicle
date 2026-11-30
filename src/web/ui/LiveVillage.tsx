import type { Phase } from "@core/types";
import type { VillageViewModel } from "@core/view";
import { sendFirstPrompt } from "../state/viewMode";
import { FinishButton } from "./FinishButton";
import { VillageApp } from "./VillageApp";

export interface LiveVillageProps {
  views: { cozy: VillageViewModel; cursed: VillageViewModel } | null;
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  canFinish: boolean;
  /** When true the Kiro hook sends the Prompt_Signal, so the "Send first prompt" fallback is not rendered. */
  hookInstalled: boolean;
  /** Defaults to `POST /api/prompt-signal`. */
  onSendFirstPrompt?: () => void;
}

/** The live village composition used by `main.tsx`. */
export function LiveVillage({ views, phase, jinxSeq, finished, canFinish, hookInstalled, onSendFirstPrompt }: LiveVillageProps) {
  const send = onSendFirstPrompt ?? (() => void sendFirstPrompt());
  return (
    <VillageApp views={views} phase={phase} jinxSeq={jinxSeq} finished={finished} onSendFirstPrompt={hookInstalled ? undefined : send}>
      <FinishButton canFinish={canFinish} phase={phase} finished={finished} />
    </VillageApp>
  );
}
