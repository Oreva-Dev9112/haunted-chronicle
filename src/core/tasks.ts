import { folderOf } from "./layout";

export interface TaskAssignment {
  /** Folder ids (sorted) of the Districts the task is assigned to. Empty when castle is true. */
  districts: string[];
  castle: boolean;
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_-]/.test(c);

/** A mention counts only when it is not part of a longer path or word. */
function boundaryOk(text: string, start: number, end: number): boolean {
  const before = text[start - 1];
  if (isWordChar(before) || before === "/" || before === ".") return false;
  const after = text[end];
  if (isWordChar(after)) return false;
  if (after === "." && isWordChar(text[end + 1])) return false;
  return true;
}

/**
 * Assign a task to the Districts of every existing file or folder path its text mentions
 * (longest path first; a matched span is consumed so shorter paths inside it do not count again).
 * A task that mentions no existing path goes to the Castle. Unknown paths are ignored.
 * A folder counts as existing when it is a District, i.e. it directly contains files.
 */
export function assignTask(text: string, filePaths: readonly string[]): TaskAssignment {
  const districtIds = new Set(filePaths.map(folderOf));
  const fileSet = new Set(filePaths);
  const known = [...new Set([...fileSet, ...districtIds])]
    .filter((p) => p !== "." && p.length > 0)
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));

  const consumed = new Array<boolean>(text.length).fill(false);
  const found = new Set<string>();

  for (const p of known) {
    let from = 0;
    for (;;) {
      const i = text.indexOf(p, from);
      if (i < 0) break;
      from = i + 1;
      const end = i + p.length;
      let free = true;
      for (let k = i; k < end; k++) {
        if (consumed[k]) {
          free = false;
          break;
        }
      }
      if (!free || !boundaryOk(text, i, end)) continue;
      for (let k = i; k < end; k++) consumed[k] = true;
      found.add(fileSet.has(p) ? folderOf(p) : p);
    }
  }

  const districts = [...found].sort();
  return { districts, castle: districts.length === 0 };
}
