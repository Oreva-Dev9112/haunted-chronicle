export interface FileNode {
  path: string;
}

export interface ImportEdge {
  from: string;
  to: string;
}

export interface TaskRecord {
  specName: string;
  line: number;
  text: string;
  done: boolean;
  /** Marked optional with `*` after the checkbox (`- [ ]*`). Never counts as unticked. */
  optional: boolean;
}

export interface StackFrame {
  path: string;
  line: number;
}

export interface TestFailure {
  testFile: string;
  message: string;
  stackFrames: StackFrame[];
}

export interface SecretFinding {
  path: string;
  line: number;
  pattern: string;
}

export interface Snapshot {
  projectName: string;
  files: FileNode[];
  omittedFileCount: number;
  importEdges: ImportEdge[];
  tasks: TaskRecord[];
  testFailures: TestFailure[];
  secretFindings: SecretFinding[];
}

// --- World_State ---

export type Phase = "cozy" | "cursed";

export interface Tile {
  q: number;
  r: number;
}

export interface Citizen {
  path: string;
  seed: number;
  name: string;
  faceVariant: number;
  houseModel: number;
  houseColor: number;
  sick: boolean;
  hasGravestone: boolean;
  districtId: string;
  tile: Tile;
}

export interface District {
  id: string;
  citizenPaths: string[];
  taskIds: string[];
  dark: boolean;
  sick: boolean;
  freed: boolean;
  seedAnchor: Tile;
}

export interface Castle {
  taskIds: string[];
  dark: boolean;
}

export interface Tombstone {
  path: string;
  tile: Tile;
  diedAtEventSeq: number;
  /** Clock time of the death (`ctx.nowMs`); saved in `.haunted/state.json`. */
  atMs: number;
  /** When the file was first seen (ms, at or before `atMs`). Absent in old saves, recordings and the demo. */
  firstSeenAtMs?: number;
  /** Its last known size in bytes. */
  sizeBytes?: number;
  /** How many files imported it in the last Snapshot before it died. */
  importedByCount?: number;
}

// --- Events (derived, not stored in Snapshot) ---

export type EventBase = { seq: number; atMs: number };

export type Event = EventBase &
  (
    /** `path` is set when the first change to a tracked File_Node (not a prompt) cursed the village. */
    | { type: "first_prompt"; path?: string }
    | { type: "citizen_sick"; path: string }
    | { type: "sickness_spread"; path: string; fromPath: string }
    | { type: "citizen_healed"; path: string }
    | { type: "secret_found"; path: string; line: number }
    | { type: "secret_removed"; path: string }
    | { type: "district_freed"; districtId: string }
    | { type: "task_ticked"; specName: string; line: number }
    | { type: "citizen_born"; path: string }
    | { type: "citizen_died"; path: string }
    | { type: "finished" }
  );

export type EventType = Event["type"];

export interface OpenGroup {
  type: EventType;
  anchorAtMs: number;
  events: Event[];
}

export interface ChronicleEntry {
  seq: number;
  atMs: number;
  eventType: EventType;
  text: string;
  evidence: { path: string; line?: number; detail?: string };
  representedCount: number;
}

export interface WorldState {
  phase: Phase;
  jinxSeq: number | null;
  finished: boolean;
  nextSeq: number;
  citizens: Citizen[];
  districts: District[];
  castle: Castle;
  tombstones: Tombstone[];
  chronicle: ChronicleEntry[];
  chronicleOpen: OpenGroup[];
  everSeenPaths: string[];
  omittedFileCount: number;
  /** Ids (`specName:line`) of unticked Tasks, sorted; lets the next derivation detect task_ticked. */
  openTaskIds: string[];
}

// --- Problems (shared by server and MCP) ---

export interface Problem {
  kind: "sickness_source" | "sick_by_import" | "secret" | "task";
  path: string | null;
  line: number | null;
  description: string;
}
