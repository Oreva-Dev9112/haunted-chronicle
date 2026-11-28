import type { Snapshot, StackFrame, TestFailure } from "./types";

/** Where a failing test's sickness comes from. */
export interface FailureLocation {
  testFile: string;
  /** The Sickness_Source file, or null if the test file has no source at all. */
  sourcePath: string | null;
  /** Line in `sourcePath` (stack frame), or the failing test's line when sourced from imports. */
  line: number;
  origin: "stack" | "import" | "none";
}

export interface SicknessResult {
  /** Sickness_Sources, sorted. */
  sources: string[];
  /** Test_Files of failing tests that exist in the Snapshot, sorted. */
  failingTestFiles: string[];
  /** Every sick path (sources, failing test files, and all transitive importers), sorted. */
  sick: string[];
  /** For each sick path not a source or failing test file: the sick path it imports (BFS parent). */
  spreadFrom: Record<string, string>;
  /** One entry per failure, in input order. */
  locations: FailureLocation[];
}

function normalize(p: string): string {
  let s = p.replace(/\\/g, "/");
  while (s.startsWith("./")) s = s.slice(2);
  return s;
}

function isInsideProject(p: string): boolean {
  return p !== "" && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.startsWith("../") && p !== "..";
}

function isNodeModules(p: string): boolean {
  return p.split("/").includes("node_modules");
}

/** First frame inside the Project, outside node_modules, not the Test_File, and a known File_Node. */
export function selectSicknessFrame(
  failure: TestFailure,
  known: ReadonlySet<string>,
): StackFrame | null {
  const testFile = normalize(failure.testFile);
  for (const frame of failure.stackFrames) {
    const p = normalize(frame.path);
    if (!isInsideProject(p) || isNodeModules(p) || p === testFile || !known.has(p)) continue;
    return { path: p, line: frame.line };
  }
  return null;
}

export function computeSickness(snapshot: Snapshot): SicknessResult {
  const known = new Set(snapshot.files.map((f) => f.path));
  const sources = new Set<string>();
  const failing = new Set<string>();
  const locations: FailureLocation[] = [];

  for (const failure of snapshot.testFailures) {
    const testFile = normalize(failure.testFile);
    const frame = selectSicknessFrame(failure, known);
    if (known.has(testFile)) failing.add(testFile);

    if (frame) {
      sources.add(frame.path);
      locations.push({ testFile, sourcePath: frame.path, line: frame.line, origin: "stack" });
      continue;
    }
    // One-hop import fallback.
    const hops = snapshot.importEdges
      .filter((e) => normalize(e.from) === testFile && known.has(normalize(e.to)))
      .map((e) => normalize(e.to));
    for (const h of hops) sources.add(h);
    const own = failure.stackFrames.find((f) => normalize(f.path) === testFile);
    const line = own ? own.line : 1;
    locations.push({
      testFile,
      sourcePath: hops.length > 0 ? [...hops].sort()[0]! : null,
      line,
      origin: hops.length > 0 ? "import" : "none",
    });
  }

  // Reverse import graph: target -> importers.
  const importers = new Map<string, string[]>();
  for (const e of snapshot.importEdges) {
    const from = normalize(e.from);
    const to = normalize(e.to);
    if (!known.has(from) || !known.has(to)) continue;
    const list = importers.get(to);
    if (list) list.push(from);
    else importers.set(to, [from]);
  }

  const visited = new Set<string>();
  const spreadFrom: Record<string, string> = {};
  const queue: string[] = [];
  for (const s of [...sources, ...failing].sort()) {
    if (!visited.has(s)) {
      visited.add(s);
      queue.push(s);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]!;
    for (const imp of (importers.get(cur) ?? []).sort()) {
      if (visited.has(imp)) continue;
      visited.add(imp);
      spreadFrom[imp] = cur;
      queue.push(imp);
    }
  }

  return {
    sources: [...sources].sort(),
    failingTestFiles: [...failing].sort(),
    sick: [...visited].sort(),
    spreadFrom,
    locations,
  };
}
