import { promises as fs } from "node:fs";
import path from "node:path";
import type { FileNode } from "@core/types";
import { IgnoreRules } from "./gitignore";

export const MAX_FILES = 300;

export interface WalkResult {
  /** Path-sorted, at most MAX_FILES entries. */
  files: FileNode[];
  omittedFileCount: number;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorts paths (code-unit order), drops duplicates, caps at `max`, and counts the rest. */
export function capFiles(paths: readonly string[], max: number = MAX_FILES): WalkResult {
  const sorted = [...new Set(paths)].sort(compare);
  return {
    files: sorted.slice(0, max).map((p) => ({ path: p })),
    omittedFileCount: Math.max(0, sorted.length - max),
  };
}

/** Groups file paths by parent folder ("" is the project root). Folders and members are sorted. */
export function groupByFolder(paths: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const p of [...paths].sort(compare)) {
    const i = p.lastIndexOf("/");
    const folder = i === -1 ? "" : p.slice(0, i);
    const list = groups.get(folder);
    if (list) list.push(p);
    else groups.set(folder, [p]);
  }
  return new Map([...groups].sort(([a], [b]) => compare(a, b)));
}

/** True for paths the Scanner never reads: `.git` and `node_modules` anywhere, `.haunted` at the root. */
export function isAlwaysExcluded(relPath: string): boolean {
  const parts = relPath.split("/");
  return parts.includes(".git") || parts.includes("node_modules") || parts[0] === ".haunted";
}

/** Lists the project's files, honoring .gitignore files, `.git`, `node_modules` and `.haunted`. */
export async function walkProject(root: string, max: number = MAX_FILES): Promise<WalkResult> {
  const rules = new IgnoreRules();
  const found: string[] = [];

  async function visit(rel: string): Promise<void> {
    const abs = rel === "" ? root : path.join(root, rel);
    let entries;
    try {
      entries = await fs.readdir(abs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compare(a.name, b.name));

    if (entries.some((e) => e.name === ".gitignore" && e.isFile())) {
      try {
        rules.add(rel, await fs.readFile(path.join(abs, ".gitignore"), "utf8"));
      } catch {
        // unreadable .gitignore: treat as absent
      }
    }

    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (isAlwaysExcluded(childRel)) continue;
      if (entry.isDirectory()) {
        if (!rules.ignores(childRel, true)) await visit(childRel);
      } else if (entry.isFile()) {
        if (!rules.ignores(childRel, false)) found.push(childRel);
      }
    }
  }

  await visit("");
  return capFiles(found, max);
}
