import { init, parse } from "es-module-lexer";
import type { ImportEdge } from "@core/types";

const CODE_EXT = /\.(?:js|jsx|ts|tsx)$/;
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];
/** Source-extension swaps: `./a.js` may mean `./a.ts` in TypeScript projects. */
const SWAPS: Record<string, string[]> = {
  ".js": [".ts", ".tsx", ".js", ".jsx"],
  ".jsx": [".tsx", ".jsx"],
  ".ts": [".ts"],
  ".tsx": [".tsx"],
};

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for files whose imports are extracted. */
export function isScannableCode(path: string): boolean {
  return CODE_EXT.test(path);
}

/** Static import and re-export specifiers of `source`, or `null` if it cannot be parsed. */
export async function extractSpecifiers(source: string): Promise<string[] | null> {
  await init;
  try {
    const [imports] = parse(source);
    const out = new Set<string>();
    for (const imp of imports) {
      // Static imports, `export ... from` and `export * from`; not dynamic imports or import.meta.
      if (imp.type === "static" || imp.type === "reexport-star") out.add(imp.specifier);
    }
    return [...out];
  } catch {
    return null;
  }
}

function normalize(fromDir: string, spec: string): string | null {
  const parts = fromDir === "" ? [] : fromDir.split("/");
  for (const seg of spec.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

/** Path aliases from `compilerOptions.paths`: pattern to project-root-relative target templates. */
export interface AliasConfig {
  /** Alias patterns (exact or with one `*`) with targets already relative to the project root. */
  entries: ReadonlyArray<{ pattern: string; targets: readonly string[] }>;
}

/** Removes comments (outside strings) and trailing commas from JSON-with-comments text. */
export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      out += " ";
    } else {
      out += c;
      i++;
    }
  }
  // Trailing commas: a comma followed only by whitespace and a closing bracket (strings skipped).
  let res = "";
  for (let k = 0; k < out.length; k++) {
    const c = out[k];
    if (c === '"') {
      let j = k + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === "\\" ? 2 : 1;
      res += out.slice(k, j + 1);
      k = j;
    } else if (c === ",") {
      let j = k + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] !== "}" && out[j] !== "]") res += c;
    } else res += c;
  }
  return res;
}

/** Builds an AliasConfig from tsconfig/jsconfig text, or `undefined` if there are none. */
export function parseAliasConfig(text: string): AliasConfig | undefined {
  let json: unknown;
  try {
    json = JSON.parse(stripJsonc(text.replace(/^\uFEFF/, "")));
  } catch {
    return undefined;
  }
  const opts = (json as { compilerOptions?: { paths?: unknown; baseUrl?: unknown } } | null)
    ?.compilerOptions;
  if (!opts || typeof opts !== "object" || !opts.paths || typeof opts.paths !== "object") {
    return undefined;
  }
  const baseDir =
    typeof opts.baseUrl === "string" ? normalize("", opts.baseUrl.replace(/\\/g, "/")) : "";
  if (baseDir === null) return undefined;
  const entries: Array<{ pattern: string; targets: string[] }> = [];
  for (const [pattern, raw] of Object.entries(opts.paths as Record<string, unknown>)) {
    if (!Array.isArray(raw) || (pattern.match(/\*/g)?.length ?? 0) > 1) continue;
    const targets: string[] = [];
    for (const t of raw) {
      if (typeof t !== "string" || t.startsWith("/") || (t.match(/\*/g)?.length ?? 0) > 1) continue;
      const full = normalize(baseDir, t.replace(/\\/g, "/"));
      if (full !== null) targets.push(full);
    }
    entries.push({ pattern, targets });
  }
  return entries.length > 0 ? { entries } : undefined;
}

/** Reads aliases from `tsconfig.json` or `jsconfig.json` in `readText`'s project; never throws. */
export async function loadAliasConfig(
  readText: (path: string) => Promise<string | undefined>,
): Promise<AliasConfig | undefined> {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    let text: string | undefined;
    try {
      text = await readText(name);
    } catch {
      text = undefined;
    }
    if (text === undefined) continue;
    const cfg = parseAliasConfig(text);
    if (cfg) return cfg;
  }
  return undefined;
}

function aliasTargets(spec: string, aliases: AliasConfig): string[] {
  let best: { star: string | null; targets: readonly string[]; len: number } | undefined;
  for (const { pattern, targets } of aliases.entries) {
    const s = pattern.indexOf("*");
    let star: string | null = null;
    let len: number;
    if (s === -1) {
      if (spec !== pattern) continue;
      len = pattern.length + 1;
    } else {
      const pre = pattern.slice(0, s);
      const post = pattern.slice(s + 1);
      if (spec.length < pre.length + post.length) continue;
      if (!spec.startsWith(pre) || !spec.endsWith(post)) continue;
      star = spec.slice(pre.length, spec.length - post.length);
      len = pre.length;
    }
    if (!best || len > best.len) best = { star, targets, len };
  }
  if (!best) return [];
  const star = best.star;
  return best.targets.map((t) => (star === null ? t : t.replace("*", star)));
}

function resolveBase(base: string, from: string, fileSet: ReadonlySet<string>): string | null {
  if (base === "") return null;
  const candidates: string[] = [base];
  const ext = /\.[^./]+$/.exec(base)?.[0];
  if (ext && SWAPS[ext]) {
    const stem = base.slice(0, -ext.length);
    for (const e of SWAPS[ext]) candidates.push(stem + e);
  }
  for (const e of EXTENSIONS) candidates.push(base + e);
  for (const e of EXTENSIONS) candidates.push(`${base}/index${e}`);
  return candidates.find((c) => c !== from && fileSet.has(c)) ?? null;
}

/**
 * Resolves a relative specifier (or, with `aliases`, a path-alias specifier) from `from`
 * to a path in `fileSet`, or `null`.
 */
export function resolveSpecifier(
  from: string,
  spec: string,
  fileSet: ReadonlySet<string>,
  aliases?: AliasConfig,
): string | null {
  if (!spec.startsWith("./") && !spec.startsWith("../") && spec !== "." && spec !== "..") {
    if (!aliases) return null;
    for (const target of aliasTargets(spec, aliases)) {
      const hit = resolveBase(target, from, fileSet);
      if (hit !== null) return hit;
    }
    return null;
  }
  const i = from.lastIndexOf("/");
  const base = normalize(i === -1 ? "" : from.slice(0, i), spec);
  if (base === null) return null;
  return resolveBase(base, from, fileSet);
}

/**
 * Builds the path-sorted Import_Graph. `readSource` returns a file's text, or
 * `undefined` when it cannot be read. Unreadable or unparseable files get no edges.
 */
export async function buildImportEdges(
  paths: readonly string[],
  readSource: (path: string) => Promise<string | undefined>,
  aliases?: AliasConfig,
): Promise<ImportEdge[]> {
  const fileSet = new Set(paths);
  const seen = new Set<string>();
  const edges: ImportEdge[] = [];
  for (const from of paths) {
    if (!isScannableCode(from)) continue;
    let source: string | undefined;
    try {
      source = await readSource(from);
    } catch {
      source = undefined;
    }
    if (source === undefined) continue;
    const specs = await extractSpecifiers(source);
    if (!specs) continue;
    for (const spec of specs) {
      const to = resolveSpecifier(from, spec, fileSet, aliases);
      if (to === null) continue;
      const key = `${from}\0${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to });
    }
  }
  return edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
}
