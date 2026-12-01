// Task 23.20: nothing is allocated inside a `useFrame` callback in the scene or the state modules.
// A simple text scan: find each `useFrame(` call, take its text up to the matching close paren, and fail on
// per-frame allocation patterns. Pure helpers that take `out` and module-level scratch objects are the way
// to stay clean. A match that is really fine goes in ALLOW with a reason.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "src", "web");
const DIRS = ["scene", "state"];

/** file (relative to src/web) -> patterns (source text of the pattern) allowed in that file's useFrame bodies, with a reason. */
const ALLOW: Record<string, { pattern: string; why: string }[]> = {
  // (none needed at the moment)
};

/** The text of the call starting at `start` (the index of `useFrame(`), up to its matching close paren. */
export function callBody(src: string, start: number): string {
  let depth = 0;
  let i = src.indexOf("(", start);
  const open = i;
  for (; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      if (i < 0) break;
    } else if (ch === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i + 2) + 1;
    } else if (ch === '"' || ch === "'") {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === "\\") i++;
    } else if (ch === "`") {
      // A template literal: skip to the closing backtick (nested `${}` with backticks is not used in these files).
      for (i++; i < src.length && src[i] !== "`"; i++) if (src[i] === "\\") i++;
    } else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return src.slice(open);
}

/** Every useFrame callback body in a source text, with its line number. */
export function useFrameBodies(src: string): { line: number; body: string }[] {
  const out: { line: number; body: string }[] = [];
  const re = /\buseFrame\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out.push({ line: src.slice(0, m.index).split("\n").length, body: callBody(src, m.index) });
  }
  return out;
}

/** Allocation patterns, tested on a body with comments removed. */
const PATTERNS: { name: string; re: RegExp }[] = [
  { name: "new Class(...)", re: /\bnew\s+[A-Z]\w*/ },
  { name: ".map(", re: /\.map\(/ },
  { name: ".filter(", re: /\.filter\(/ },
  { name: ".slice(", re: /\.slice\(/ },
  { name: "array spread", re: /\[\s*\.\.\./ },
  { name: "template literal", re: /`/ },
  { name: "Math.random()", re: /Math\.random\(/ },
  { name: "Array.from(", re: /Array\.from\(/ },
  { name: "structuredClone", re: /structuredClone\(/ },
];

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

/** Names of React state setters declared in the file. */
const stateSetters = (src: string): string[] => [...src.matchAll(/const \[\s*\w+\s*,\s*(set\w+)\s*\]\s*=\s*useState/g)].map((m) => m[1]!);

export function violationsIn(file: string, src: string): string[] {
  const found: string[] = [];
  const setters = stateSetters(src);
  for (const { line, body } of useFrameBodies(src)) {
    const text = stripComments(body);
    for (const p of PATTERNS) {
      if (!p.re.test(text)) continue;
      if (ALLOW[file]?.some((a) => a.pattern === p.name)) continue;
      found.push(`${file}:${line} ${p.name}`);
    }
    // A closure made per frame: a second arrow function or `function` inside the callback.
    const arrows = text.match(/=>/g)?.length ?? 0;
    if (arrows > 1 && !ALLOW[file]?.some((a) => a.pattern === "closure")) found.push(`${file}:${line} closure (inner arrow function)`);
    if (/\bfunction\b/.test(text) && !ALLOW[file]?.some((a) => a.pattern === "closure")) found.push(`${file}:${line} closure (function expression)`);
    for (const setter of setters) if (new RegExp(`\\b${setter}\\(`).test(text)) found.push(`${file}:${line} React setState ${setter}()`);
  }
  return found;
}

function sources(): { file: string; src: string }[] {
  const out: { file: string; src: string }[] = [];
  for (const d of DIRS) {
    for (const name of readdirSync(join(ROOT, d))) {
      if (!/\.(ts|tsx)$/.test(name)) continue;
      const file = `${d}/${name}`;
      out.push({ file, src: readFileSync(join(ROOT, file), "utf8") });
    }
  }
  return out;
}

describe("no allocation inside useFrame (task 23.20)", () => {
  it("the scan finds useFrame calls and ends them at the matching paren", () => {
    const bodies = useFrameBodies("a(); useFrame((s) => { f(`x)`, \"(\"); });\nb(); useFrame(() => {})");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.body).toBe('((s) => { f(`x)`, "("); })');
  });

  it("flags a body that allocates", () => {
    const bad = "useFrame(() => { const v = new THREE.Vector3(); xs.map((x) => x); });";
    expect(violationsIn("x.tsx", bad).length).toBeGreaterThanOrEqual(2);
  });

  it("scene and state useFrame callbacks allocate nothing", () => {
    const all = sources().flatMap(({ file, src }) => violationsIn(file, src));
    expect(all).toEqual([]);
  });

  it("scans a meaningful number of callbacks", () => {
    const n = sources().reduce((sum, { src }) => sum + useFrameBodies(src).length, 0);
    expect(n).toBeGreaterThan(25);
  });
});
