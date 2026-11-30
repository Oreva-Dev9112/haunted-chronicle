// Deterministic synthetic long session shaped like this repo (paths, imports, tasks, test
// failures, secret findings; no file contents). Used by the size and timeline tests.
import type { Recording, RecordingFrame } from "@core/recording";
import type { ImportEdge, Snapshot, TaskRecord, TestFailure, SecretFinding } from "@core/types";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS: [string, number, string][] = [
  ["src/core", 0.1, ".ts"],
  ["src/server", 0.05, ".ts"],
  ["src/server/scanner", 0.04, ".ts"],
  ["src/server/test-runner", 0.02, ".ts"],
  ["src/mcp", 0.02, ".ts"],
  ["src/cli", 0.05, ".ts"],
  ["src/web/scene", 0.1, ".tsx"],
  ["src/web/ui", 0.06, ".tsx"],
  ["src/web/state", 0.03, ".ts"],
  ["src/demo", 0.03, ".ts"],
  ["tests/core", 0.25, ".test.ts"],
  ["tests/server", 0.08, ".test.ts"],
  ["tests/web", 0.08, ".test.tsx"],
  ["tests/cli", 0.03, ".test.ts"],
  [".kiro/specs/haunted-chronicle", 0.02, ".md"],
  [".kiro/steering", 0.02, ".md"],
];
const WORDS = "village house citizen sickness spread chronicle district castle tombstone lantern recording snapshot scanner watcher property layout".split(" ");

export interface SessionShape {
  files: number;
  frames: number;
  durationMs: number;
  seed?: number;
}

/** A Recording of `frames` frames over `durationMs`, starting with `files` files. */
export function syntheticSession({ files: fileCount, frames: frameCount, durationMs, seed = 7 }: SessionShape): Recording {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const word = () => pick(WORDS);
  let serial = 0;
  const newPath = (): string => {
    let x = r();
    for (const [dir, w, ext] of DIRS) {
      if ((x -= w) <= 0) return `${dir}/${word()}-${word()}-${serial++}${ext}`;
    }
    return `README-${serial++}.md`;
  };
  const sentence = (n: number) => Array.from({ length: n }, word).join(" ");

  let paths = Array.from({ length: fileCount }, newPath).sort();
  const edgesOf = (from: string): ImportEdge[] => {
    if (!from.endsWith(".ts") && !from.endsWith(".tsx")) return [];
    return Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({ from, to: pick(paths) })).filter((e) => e.to !== from);
  };
  let edges = new Map(paths.map((p) => [p, edgesOf(p)]));
  const tasks: TaskRecord[] = Array.from({ length: 170 }, (_, i) => ({
    specName: "haunted-chronicle",
    line: 10 + i * 4,
    text: `${i}.1 Implement the ${sentence(4)} - Create \`${pick(paths)}\` with the ${sentence(8)}`,
    done: r() < 0.6,
    optional: r() < 0.2,
  }));
  let failures: TestFailure[] = [];
  let secrets: SecretFinding[] = [];

  const snapshot = (): Snapshot => ({
    projectName: "haunted-chronicle",
    files: paths.map((path) => ({ path })),
    omittedFileCount: 0,
    importEdges: paths.flatMap((p) => edges.get(p) ?? []),
    tasks: tasks.map((t) => ({ ...t })),
    testFailures: failures,
    secretFindings: secrets,
  });

  // Gaps: about two thirds are short bursts (save, rescan, test run); the rest share the idle time.
  const gaps = Array.from({ length: Math.max(0, frameCount - 1) }, () => (r() < 0.65 ? 200 + Math.floor(r() * 1600) : -r()));
  const shortTotal = gaps.filter((g) => g > 0).reduce((a, b) => a + b, 0);
  const longWeight = gaps.filter((g) => g < 0).reduce((a, b) => a - b, 0);
  const idle = Math.max(0, durationMs - shortTotal);
  const real = gaps.map((g) => (g > 0 ? g : Math.floor((-g / longWeight) * idle)));

  const frames: RecordingFrame[] = [];
  let atMs = 0;
  for (let i = 0; i < frameCount; i++) {
    if (i > 0) {
      atMs += real[i - 1]!;
      const x = r();
      if (x < 0.45) {
        const p = pick(paths);
        edges.set(p, edgesOf(p));
      } else if (x < 0.55) {
        const p = newPath();
        paths = [...paths, p].sort();
        edges.set(p, edgesOf(p));
      } else if (x < 0.58 && paths.length > 1) {
        const p = pick(paths);
        paths = paths.filter((q) => q !== p);
        edges = new Map([...edges].filter(([k]) => k !== p).map(([k, v]) => [k, v.filter((e) => e.to !== p)]));
      } else if (x < 0.85) {
        failures = Array.from({ length: Math.floor(r() * 5) }, () => ({
          testFile: pick(paths.filter((p) => p.startsWith("tests/"))),
          message: `AssertionError: expected ${sentence(3)} to equal ${sentence(3)}`,
          stackFrames: Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ path: pick(paths), line: 1 + Math.floor(r() * 300) })),
        }));
      } else if (x < 0.97) {
        const t = pick(tasks);
        t.done = !t.done;
      } else {
        secrets = secrets.length > 0 ? [] : [{ path: pick(paths), line: 1 + Math.floor(r() * 80), pattern: "aws-access-key" }];
      }
    }
    const frame: RecordingFrame = { atMs, snapshot: snapshot() };
    if (i === Math.floor(frameCount / 10)) frame.signal = "prompt";
    frames.push(frame);
  }
  return { frames };
}
