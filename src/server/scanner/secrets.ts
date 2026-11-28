import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { findSecrets, MAX_SECRET_SCAN_BYTES } from "@core/secrets";
import type { SecretFinding } from "@core/types";

/** A file is binary if its first 8000 bytes contain a NUL byte. */
export function isBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/** Secret findings for one project-relative file. Skips binary files and files over 1 MB. */
export async function scanFileForSecrets(root: string, relPath: string): Promise<SecretFinding[]> {
  try {
    const abs = join(root, relPath);
    const st = await stat(abs);
    if (!st.isFile() || st.size > MAX_SECRET_SCAN_BYTES) return [];
    const buf = await readFile(abs);
    if (isBinary(buf)) return [];
    return findSecrets(relPath, buf.toString("utf8"));
  } catch {
    return [];
  }
}

/** Findings for all given files, sorted by path, line, pattern. */
export async function scanSecrets(root: string, paths: readonly string[]): Promise<SecretFinding[]> {
  const all = (await Promise.all(paths.map((p) => scanFileForSecrets(root, p)))).flat();
  return all.sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      a.line - b.line ||
      (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0),
  );
}
