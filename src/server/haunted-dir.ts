// The one place that creates `.haunted/`. It also writes `.haunted/.gitignore` (`*`) when missing,
// so a user's project never commits the runtime files.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const HAUNTED_DIR = ".haunted";

/** Creates `<root>/.haunted` and its `.gitignore`; returns the directory path. */
export async function ensureHauntedDir(projectRoot: string): Promise<string> {
  const dir = join(projectRoot, HAUNTED_DIR);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  return dir;
}
