// Facts shown on hover cards (task 23.25): import counts, why a citizen is sick, and which lines hold a secret.
// Pure. Secret values are never read: a SecretFinding has no value, and only line numbers are kept here.
import { formatSize, lifetime } from "./lifetime";
import { computeSickness } from "./sickness";
import type { Snapshot, Tombstone, WorldState } from "./types";
import type { ViewMode } from "./view";

/** Why a citizen is sick: it is the file a failing test points at, the failing test itself, or it imports a sick file. */
export type SickCause =
  | { kind: "source"; testFile: string; line?: number }
  | { kind: "test"; testFile: string }
  | { kind: "caught"; from: string };

export interface CitizenDetail {
  /** Files this one imports (resolved edges to files in the village). */
  imports: number;
  /** Files that import this one. */
  importedBy: number;
  sick?: SickCause;
  /** Lines with a secret, sorted; line numbers only. */
  secretLines?: number[];
}
export type CitizenDetails = Record<string, CitizenDetail>;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function normalize(p: string): string {
  let s = p.replace(/\\/g, "/");
  while (s.startsWith("./")) s = s.slice(2);
  return s;
}

/** Details of every citizen of `world`, from the Snapshot it was derived from. Ignores the Phase. */
export function citizenDetails(snapshot: Snapshot, world: WorldState): CitizenDetails {
  const known = new Set(world.citizens.map((c) => c.path));
  const importsOf = new Map<string, Set<string>>();
  const importersOf = new Map<string, Set<string>>();
  for (const e of snapshot.importEdges) {
    const from = normalize(e.from);
    const to = normalize(e.to);
    if (from === to || !known.has(from) || !known.has(to)) continue;
    (importsOf.get(from) ?? importsOf.set(from, new Set()).get(from)!).add(to);
    (importersOf.get(to) ?? importersOf.set(to, new Set()).get(to)!).add(from);
  }

  const sickness = computeSickness(snapshot);
  const failing = new Set(sickness.failingTestFiles);
  // The first failure (by test file, then input order) that points at each source.
  const sourceCause = new Map<string, { testFile: string; line?: number }>();
  const ordered = sickness.locations
    .map((l, i) => ({ l, i }))
    .sort((a, b) => cmp(a.l.testFile, b.l.testFile) || a.i - b.i);
  for (const { l } of ordered) {
    if (l.sourcePath === null || sourceCause.has(l.sourcePath)) continue;
    sourceCause.set(l.sourcePath, l.origin === "stack" ? { testFile: l.testFile, line: l.line } : { testFile: l.testFile });
  }
  // A one-hop import fallback names every hop of the test file as a source, not only the first.
  for (const l of sickness.locations) {
    if (l.origin !== "import") continue;
    for (const e of snapshot.importEdges) {
      const to = normalize(e.to);
      if (normalize(e.from) === l.testFile && sickness.sources.includes(to) && !sourceCause.has(to)) {
        sourceCause.set(to, { testFile: l.testFile });
      }
    }
  }

  const lines = new Map<string, Set<number>>();
  for (const s of snapshot.secretFindings) (lines.get(s.path) ?? lines.set(s.path, new Set()).get(s.path)!).add(s.line);

  const details: CitizenDetails = Object.create(null) as CitizenDetails;
  for (const c of world.citizens) {
    const d: CitizenDetail = { imports: importsOf.get(c.path)?.size ?? 0, importedBy: importersOf.get(c.path)?.size ?? 0 };
    const src = sourceCause.get(c.path);
    if (src) d.sick = { kind: "source", ...src };
    else if (failing.has(c.path)) d.sick = { kind: "test", testFile: c.path };
    else if (sickness.spreadFrom[c.path] !== undefined) d.sick = { kind: "caught", from: sickness.spreadFrom[c.path]! };
    const secret = lines.get(c.path);
    if (secret && secret.size > 0) d.secretLines = [...secret].sort((a, b) => a - b);
    details[c.path] = d;
  }
  return details;
}

// --- Wire form ---------------------------------------------------------------------------------------------
// One entry per citizen, in `world.citizens` order, so no path is repeated: `[imports, importedBy]`, or
// `[imports, importedBy, sick | null, lines]` when the file is sick or holds a secret. A sick cause is
// `["s", testFile, line?]`, `["t", testFile]` or `["c", from]`.

export type SickWire = ["s", string, number?] | ["t", string] | ["c", string];
export type DetailWire = [number, number] | [number, number, SickWire | null, number[]];

export function encodeDetails(details: CitizenDetails, world: Pick<WorldState, "citizens">): DetailWire[] {
  return world.citizens.map((c) => {
    const d = details[c.path] ?? { imports: 0, importedBy: 0 };
    if (!d.sick && !d.secretLines) return [d.imports, d.importedBy];
    let sick: SickWire | null = null;
    if (d.sick?.kind === "source") sick = d.sick.line === undefined ? ["s", d.sick.testFile] : ["s", d.sick.testFile, d.sick.line];
    else if (d.sick?.kind === "test") sick = ["t", d.sick.testFile];
    else if (d.sick?.kind === "caught") sick = ["c", d.sick.from];
    return [d.imports, d.importedBy, sick, d.secretLines ?? []];
  });
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function parseSick(v: unknown): SickCause | null | undefined {
  if (v === null) return null;
  if (!Array.isArray(v) || typeof v[1] !== "string") return undefined;
  if (v[0] === "s" && (v.length === 2 || (v.length === 3 && isCount(v[2])))) {
    return v.length === 3 ? { kind: "source", testFile: v[1], line: v[2] as number } : { kind: "source", testFile: v[1] };
  }
  if (v[0] === "t" && v.length === 2) return { kind: "test", testFile: v[1] };
  if (v[0] === "c" && v.length === 2) return { kind: "caught", from: v[1] };
  return undefined;
}

/**
 * Validates the `details` of a world message against the citizens it describes. Never throws; a bad shape
 * (not an array, wrong length, wrong types) returns null and the page shows cards without details.
 */
export function parseDetails(raw: unknown, citizens: readonly { path: string }[]): CitizenDetails | null {
  if (!Array.isArray(raw) || raw.length !== citizens.length) return null;
  const out: CitizenDetails = Object.create(null) as CitizenDetails;
  for (let i = 0; i < raw.length; i++) {
    const e: unknown = raw[i];
    if (!Array.isArray(e) || (e.length !== 2 && e.length !== 4) || !isCount(e[0]) || !isCount(e[1])) return null;
    const d: CitizenDetail = { imports: e[0], importedBy: e[1] };
    if (e.length === 4) {
      const sick = parseSick(e[2]);
      if (sick === undefined || !Array.isArray(e[3]) || !e[3].every(isCount)) return null;
      if (sick) d.sick = sick;
      if (e[3].length > 0) d.secretLines = [...(e[3] as number[])];
    }
    out[citizens[i]!.path] = d;
  }
  return out;
}

/** The details a Cozy_View may hold: import counts only. Sickness and secrets never reach it. */
export function concealDetails(details: CitizenDetails): CitizenDetails {
  const out: CitizenDetails = Object.create(null) as CitizenDetails;
  for (const [path, d] of Object.entries(details)) out[path] = { imports: d.imports, importedBy: d.importedBy };
  return out;
}

// --- Card text -----------------------------------------------------------------------------------------------

const MAX_LINES_SHOWN = 5;

/** "line 3", "lines 3, 9", "lines 3, 9, 12, 14, 20 and 4 more". */
export function lineList(lines: readonly number[]): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  if (sorted.length === 1) return `line ${sorted[0]}`;
  const shown = sorted.slice(0, MAX_LINES_SHOWN).join(", ");
  return sorted.length > MAX_LINES_SHOWN ? `lines ${shown} and ${sorted.length - MAX_LINES_SHOWN} more` : `lines ${shown}`;
}

export interface CardCitizen {
  path: string;
  /** The citizen's generated name, the card heading. */
  name: string;
  /** The Cursed_View's sick and gravestone flags; always false in the Cozy_View. */
  redTint?: boolean;
  gravestone?: boolean;
}

/**
 * Lines of a citizen's hover card: the citizen's name (the heading), the file path, the state, then the import counts.
 * The Cozy_View always says "Healthy": it never shows sickness or a secret, whatever `details` holds.
 */
export function citizenCardLines(mode: ViewMode, citizen: CardCitizen, details: CitizenDetail | undefined): string[] {
  const out = [citizen.name, citizen.path];
  const state: string[] = [];
  if (mode === "cursed") {
    if (citizen.redTint) {
      const s = details?.sick;
      if (s?.kind === "source") state.push(s.line === undefined ? `Sick: failing test ${s.testFile}` : `Sick: failing test ${s.testFile}, line ${s.line}`);
      else if (s?.kind === "test") state.push(`Sick: failing test ${s.testFile}`);
      else if (s?.kind === "caught") state.push(`Sick: caught it from ${baseName(s.from)}`);
      else state.push("Sick");
    }
    if (citizen.gravestone) {
      state.push(details?.secretLines?.length ? `Secret buried here, ${lineList(details.secretLines)}` : "Secret buried here");
    }
  }
  out.push(...(state.length > 0 ? state : ["Healthy"]));
  if (details) out.push(`Imports ${details.imports} · Imported by ${details.importedBy}`);
  return out;
}

/** Lines of a dead file's card. Lines whose data is missing (the demo has none) are left out. */
export function tombstoneCardLines(
  t: Tombstone,
  nowMs: number,
  formatTime: (atMs: number, nowMs: number) => string,
): string[] {
  const out = [`Here lies ${baseName(t.path)}`, `Died ${formatTime(t.atMs, nowMs)}`];
  if (t.firstSeenAtMs !== undefined) out.push(`Lived ${lifetime(t.firstSeenAtMs, t.atMs)}`);
  if (t.sizeBytes !== undefined) out.push(`Size ${formatSize(t.sizeBytes)}`);
  if (t.importedByCount !== undefined) out.push(`Imported by ${t.importedByCount} ${t.importedByCount === 1 ? "file" : "files"}`);
  out.push("Dead, but not forgotten.");
  return out;
}

/** Lines of a secret grave's card: only the place, never the value or the pattern. */
export function secretGraveCardLines(path: string, lines: readonly number[]): string[] {
  return ["A secret lies buried here", lines.length > 0 ? `${path}, ${lineList(lines)}` : path];
}
