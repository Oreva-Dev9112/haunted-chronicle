/**
 * MCP tools (req 16.1, 16.3-16.6, 16.9, 16.10, 16.12). Every answer is built from one fresh
 * `GET /api/state` of the live village server with pure core functions. Results never depend on
 * Phase or View_Mode, and nothing is cached between calls.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { StateResponse } from "@core/api";
import { deriveProblems } from "@core/problems";
import type { Problem } from "@core/types";
import type { VillageClient } from "./client";

export const TOOL_NAMES = ["whats_haunting", "world_status", "declare_finished"] as const;

/** Returned by `declare_finished` when the user has already declared the project finished (req 16.6). */
export const DECLARE_FINISHED_ALREADY = "The user has already declared this project finished. Nothing more to do.";

/**
 * Refusal returned by `declare_finished` (req 13.4, 16.6). The tool never sets the Finished flag;
 * it tells the user to press the button in the village themselves.
 */
export function declareFinishedRefusal(status: { canFinish: boolean }, url: string | null): string {
  const where = url ? `Open the village at ${url} and press` : "Open the village and press";
  return [
    `Only you can declare this project finished. I cannot do it for you. ${where} the "It is finished" button yourself.`,
    status.canFinish
      ? 'The button is ready.'
      : "The village still has problems, so the button is not ready yet. `whats_haunting` lists them.",
  ].join("\n");
}

/** Text of the `declare_finished` result for a `/api/finish-status` reply. */
export function declareFinishedText(status: { finished: boolean; canFinish: boolean }, url: string | null): string {
  return status.finished ? DECLARE_FINISHED_ALREADY : declareFinishedRefusal(status, url);
}

export interface HauntingItem {
  path: string | null;
  line: number | null;
  description: string;
}

export interface WorldStatus {
  phase: "cozy" | "cursed";
  fileCount: number;
  districtCount: number;
  freedDistrictCount: number;
  sickCitizenCount: number;
  untickedTaskCount: number;
  optionalUntickedTaskCount: number;
  secretFindingCount: number;
  finished: boolean;
}

/** The current problems of `state` as `{ path, line, description }` items (req 16.3, 16.4). */
export function hauntingItems(state: Pick<StateResponse, "snapshot" | "world">): HauntingItem[] {
  return deriveProblems(state.snapshot, state.world).map((p: Problem) => ({
    path: p.path,
    line: p.line,
    description: p.description,
  }));
}

/** The file the orb spotlights for `whats_haunting`: the first Sickness_Source with a path, else the first problem with a path. Null when none. */
export function rootCausePath(problems: readonly Pick<Problem, "kind" | "path">[]): string | null {
  const source = problems.find((p) => p.kind === "sickness_source" && p.path !== null);
  return source?.path ?? problems.find((p) => p.path !== null)?.path ?? null;
}
function location(item: HauntingItem): string {
  const path = item.path ?? "(project)";
  return item.line === null ? path : `${path}:${item.line}`;
}

/** Plain-text rendering of `whats_haunting`: one `path:line - description` line per problem. */
export function formatHaunting(items: readonly HauntingItem[], optionalCount = 0): string {
  const optionalLine =
    optionalCount > 0
      ? `${optionalCount} optional task${optionalCount === 1 ? "" : "s"} unticked (not problems)`
      : null;
  if (items.length === 0) {
    return ["Nothing is haunting this project. There are no problems.", ...(optionalLine ? [optionalLine] : [])].join("\n");
  }
  const head = `${items.length} problem${items.length === 1 ? "" : "s"} haunting this project:`;
  return [head, ...items.map((i) => `- ${location(i)} - ${i.description}`), ...(optionalLine ? ["", optionalLine] : [])].join("\n");
}

/** Number of unticked tasks marked optional. They are never problems. */
export function optionalUntickedCount(snapshot: Pick<StateResponse["snapshot"], "tasks">): number {
  return snapshot.tasks.filter((t) => !t.done && t.optional).length;
}

/** Counts and flags of `world_status` (req 16.5), read from the real Snapshot and World_State. */
export function worldStatus(state: Pick<StateResponse, "snapshot" | "world">): WorldStatus {
  const { snapshot, world } = state;
  return {
    phase: world.phase,
    fileCount: snapshot.files.length,
    districtCount: world.districts.length,
    freedDistrictCount: world.districts.filter((d) => d.freed).length,
    sickCitizenCount: world.citizens.filter((c) => c.sick).length,
    untickedTaskCount: snapshot.tasks.filter((t) => !t.done && !t.optional).length,
    optionalUntickedTaskCount: optionalUntickedCount(snapshot),
    secretFindingCount: snapshot.secretFindings.length,
    finished: world.finished,
  };
}

export function formatWorldStatus(s: WorldStatus): string {
  return [
    `Phase: ${s.phase}`,
    `Files: ${s.fileCount}`,
    `Districts: ${s.districtCount}`,
    `Freed districts: ${s.freedDistrictCount}`,
    `Sick citizens: ${s.sickCitizenCount}`,
    `Unticked tasks: ${s.untickedTaskCount}`,
    `Optional unticked tasks: ${s.optionalUntickedTaskCount} (not problems)`,
    `Secret findings: ${s.secretFindingCount}`,
    `Finished: ${s.finished ? "yes" : "no"}`,
  ].join("\n");
}

function errorResult(err: unknown): CallToolResult {
  const text = err instanceof Error ? err.message : String(err);
  return { isError: true, content: [{ type: "text", text }] };
}

export function registerTools(server: McpServer, client: VillageClient): void {
  server.registerTool(
    "whats_haunting",
    {
      title: "What's haunting the project",
      description:
        "List the real problems in this project: failing code (with file and line), files sick because they import failing code, " +
        "possible secrets (pattern and line, never the value), and unticked spec tasks. Optional tasks (marked with * after the checkbox) are reported as a separate count, not as problems. An empty list means nothing is haunting it.",
      annotations: { readOnlyHint: true },
    },
    async (): Promise<CallToolResult> => {
      try {
        const state = await client.getState();
        const items = hauntingItems(state);
        // Cosmetic only (the orb flies to the root cause): its failure never changes the answer.
        const focus = rootCausePath(deriveProblems(state.snapshot, state.world));
        if (focus !== null) await client.postFocus(focus);
        const optionalUntickedTasks = optionalUntickedCount(state.snapshot);
        return {
          content: [{ type: "text", text: formatHaunting(items, optionalUntickedTasks) }],
          structuredContent: { problems: items, optionalUntickedTasks },
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "world_status",
    {
      title: "Village status",
      description:
        "Phase, file, district, freed district, sick citizen, unticked task, optional unticked task and secret finding counts, and the Finished flag of this project's village.",
      annotations: { readOnlyHint: true },
    },
    async (): Promise<CallToolResult> => {
      try {
        const status = worldStatus(await client.getState());
        return {
          content: [{ type: "text", text: formatWorldStatus(status) }],
          structuredContent: { ...status },
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "declare_finished",
    {
      title: "Declare finished",
      description:
        "Ask whether the project is declared finished. This tool cannot set the Finished flag: only the user can, by pressing the \"It is finished\" button on the village page. " +
        "It reports a refusal telling the user to do that, or that the user already did.",
      annotations: { readOnlyHint: true },
    },
    async (): Promise<CallToolResult> => {
      try {
        const status = await client.getFinishStatus();
        return { content: [{ type: "text", text: declareFinishedText(status, status.url) }] };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
