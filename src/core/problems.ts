// Problem derivation shared by the village server (`/api/state`) and the MCP_Server
// (`whats_haunting`). Single implementation of req 16.4. Reads the real Snapshot and World_State
// and never looks at `phase`, `finished`, or any View_Mode (req 16.12, 21.11).
import { computeSickness } from "./sickness";
import type { Problem, Snapshot, WorldState } from "./types";

export type { Problem } from "./types";

const KIND_ORDER: Record<Problem["kind"], number> = {
  sickness_source: 0,
  sick_by_import: 1,
  secret: 2,
  task: 3,
};

const MAX_MESSAGE = 200;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** First non-empty line of a failure message, trimmed and capped, for a one-line description. */
function summarize(message: string): string {
  const first = message.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  if (first.length === 0) return "no message";
  return first.length > MAX_MESSAGE ? first.slice(0, MAX_MESSAGE - 3) + "..." : first;
}

/** Repository path of the tasks.md that holds a Task of `specName`. */
export function tasksFilePath(specName: string): string {
  return `.kiro/specs/${specName}/tasks.md`;
}

/**
 * The current problems: Sickness_Sources with their failure messages and stack-frame lines,
 * files Sick because they import a Sick file, secret findings (pattern and line, never a value),
 * and unticked Tasks (tasks.md line). Returns `[]` when there are none (req 16.10). Every file
 * path is a Citizen of `world` that is present in `snapshot`; tasks point to their tasks.md.
 * Output is deduplicated and sorted by kind, path, line, description.
 */
export function deriveProblems(snapshot: Snapshot, world: WorldState): Problem[] {
  const present = new Set(snapshot.files.map((f) => f.path));
  const citizens = new Map(world.citizens.filter((c) => present.has(c.path)).map((c) => [c.path, c]));
  const isSick = (p: string): boolean => citizens.get(p)?.sick === true;

  const out: Problem[] = [];
  const sickness = computeSickness(snapshot);

  // Sickness_Sources, one per failure (req 16.4).
  snapshot.testFailures.forEach((failure, i) => {
    const loc = sickness.locations[i]!;
    const message = summarize(failure.message);
    if (loc.origin === "stack" && loc.sourcePath !== null) {
      if (!isSick(loc.sourcePath)) return;
      out.push({
        kind: "sickness_source",
        path: loc.sourcePath,
        line: loc.line,
        description: `Failing test ${loc.testFile} breaks here: ${message}`,
      });
      return;
    }
    if (loc.origin === "import") {
      // No in-Project frame: every direct import of the Test_File is a source; line unknown.
      const hops = snapshot.importEdges
        .filter((e) => e.from === loc.testFile && isSick(e.to))
        .map((e) => e.to);
      for (const h of [...new Set(hops)].sort(cmp)) {
        out.push({
          kind: "sickness_source",
          path: h,
          line: null,
          description: `Imported by failing test ${loc.testFile} (no stack frame in this file): ${message}`,
        });
      }
      return;
    }
    // No source at all: the failing Test_File itself is the only sick place.
    if (isSick(loc.testFile)) {
      out.push({
        kind: "sickness_source",
        path: loc.testFile,
        line: loc.line,
        description: `Failing test: ${message}`,
      });
    }
  });

  // Files Sick only because they import a Sick file (req 16.4).
  for (const [path, from] of Object.entries(sickness.spreadFrom)) {
    if (!isSick(path)) continue;
    out.push({
      kind: "sick_by_import",
      path,
      line: null,
      description: `Sick because it imports sick file ${from}`,
    });
  }

  // Secret findings: pattern name and line only, never the value.
  for (const s of snapshot.secretFindings) {
    if (!citizens.has(s.path)) continue;
    out.push({
      kind: "secret",
      path: s.path,
      line: s.line,
      description: `Possible secret (${s.pattern})`,
    });
  }

  // Unticked Tasks (optional ones are not problems).
  for (const t of snapshot.tasks) {
    if (t.done || t.optional) continue;
    out.push({
      kind: "task",
      path: tasksFilePath(t.specName),
      line: t.line,
      description: `Unticked task in spec ${t.specName}: ${t.text}`,
    });
  }

  const seen = new Set<string>();
  return out
    .filter((p) => {
      const key = JSON.stringify([p.kind, p.path, p.line, p.description]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        cmp(a.path ?? "", b.path ?? "") ||
        (a.line ?? 0) - (b.line ?? 0) ||
        cmp(a.description, b.description),
    );
}
