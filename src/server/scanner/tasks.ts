import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TaskRecord } from "@core/types";

const CHECKBOX = /^\s*[-*+]\s+\[([ xX\-~])\](\*?)\s*(.*?)\s*$/;

/** Checkbox lines of one tasks.md. `line` is 1-based. Only `[x]`/`[X]` counts as done. */
export function parseTasksMarkdown(specName: string, content: string): TaskRecord[] {
  const out: TaskRecord[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = CHECKBOX.exec(lines[i]!);
    if (!m) continue;
    out.push({ specName, line: i + 1, text: m[3]!, done: m[1] === "x" || m[1] === "X", optional: m[2] === "*" });
  }
  return out;
}

/** Tasks from every `.kiro/specs/*\/tasks.md` under `root`, sorted by spec name then line. */
export async function extractTasks(root: string): Promise<TaskRecord[]> {
  const specsDir = join(root, ".kiro", "specs");
  let entries;
  try {
    entries = await readdir(specsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  const out: TaskRecord[] = [];
  for (const name of names) {
    let content: string;
    try {
      content = await readFile(join(specsDir, name, "tasks.md"), "utf8");
    } catch {
      continue;
    }
    out.push(...parseTasksMarkdown(name, content));
  }
  return out;
}
