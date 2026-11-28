import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { StackFrame, TestFailure } from "@core/types";

export const TEST_RESULTS_FILE = ".haunted/test-results.json";

const FRAME = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+)(?::\d+)?\)?\s*$/;

function toPosix(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

/** Project-relative POSIX path when inside `root`; otherwise the normalised absolute path. */
function normalizePath(root: string, raw: string): string {
  let p = raw;
  if (p.startsWith("file://")) {
    try {
      p = fileURLToPath(p);
    } catch {
      return p;
    }
  }
  const abs = isAbsolute(p) ? resolve(p) : resolve(root, p);
  const rel = relative(resolve(root), abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return toPosix(abs);
  return toPosix(rel);
}

/** Stack frames (path + 1-based line) in stack order from failure message text. */
export function parseStackFrames(root: string, text: string): StackFrame[] {
  const out: StackFrame[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = FRAME.exec(line);
    if (!m) continue;
    const lineNo = Number(m[2]);
    if (!Number.isInteger(lineNo) || lineNo < 1) continue;
    out.push({ path: normalizePath(root, m[1]!), line: lineNo });
  }
  return out;
}

function firstLine(text: string): string {
  const stripped = text.replace(/\u001b\[[0-9;]*m/g, "");
  for (const l of stripped.split(/\r?\n/)) {
    if (l.trim() !== "" && !FRAME.test(l)) return l.trim();
  }
  return stripped.trim();
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/**
 * Pure conversion of parsed Vitest JSON into failures. Never throws.
 * Failures whose Test_File is not in `knownPaths` are discarded.
 */
export function parseTestResults(
  root: string,
  json: unknown,
  knownPaths: ReadonlySet<string>,
): TestFailure[] {
  if (typeof json !== "object" || json === null) return [];
  const out: TestFailure[] = [];
  for (const entry of asArray((json as { testResults?: unknown }).testResults)) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as { name?: unknown; message?: unknown; assertionResults?: unknown };
    if (typeof e.name !== "string") continue;
    const testFile = normalizePath(root, e.name);
    if (!knownPaths.has(testFile)) continue;
    let any = false;
    for (const a of asArray(e.assertionResults)) {
      if (typeof a !== "object" || a === null) continue;
      const ar = a as { status?: unknown; failureMessages?: unknown };
      if (ar.status !== "failed") continue;
      const msgs = asArray(ar.failureMessages).filter((m): m is string => typeof m === "string");
      const text = msgs.join("\n");
      out.push({ testFile, message: firstLine(text), stackFrames: parseStackFrames(root, text) });
      any = true;
    }
    if (!any && typeof e.message === "string" && e.message.trim() !== "") {
      const status = (entry as { status?: unknown }).status;
      if (status === "failed") {
        out.push({
          testFile,
          message: firstLine(e.message),
          stackFrames: parseStackFrames(root, e.message),
        });
      }
    }
  }
  return out;
}

/** Reads `.haunted/test-results.json`. Missing or invalid file means no results. */
export async function readTestResults(
  root: string,
  knownPaths: Iterable<string>,
): Promise<TestFailure[]> {
  let raw: string;
  try {
    raw = await readFile(resolve(root, TEST_RESULTS_FILE), "utf8");
  } catch {
    return [];
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return [];
  }
  try {
    return parseTestResults(root, json, new Set(knownPaths));
  } catch {
    return [];
  }
}
