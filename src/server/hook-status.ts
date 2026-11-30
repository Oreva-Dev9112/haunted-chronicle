import { unwatchFile, watchFile } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { HOOK_FILE_PATH, isHauntedHookInstalled } from "@core/hook-file";

/** Reads `.kiro/hooks/haunted-chronicle.json` and reports whether it installs the prompt hook. */
export async function readHookInstalled(projectRoot: string): Promise<boolean> {
  try {
    return isHauntedHookInstalled(await readFile(join(projectRoot, HOOK_FILE_PATH), "utf8"));
  } catch {
    return false;
  }
}

export interface HookWatcher {
  installed(): boolean;
  close(): void;
}

/**
 * Tracks the hook file with a cheap stat poll on that one path, so it works even when `.kiro/hooks`
 * is gitignored and unseen by the Scanner. `onChange` fires only when the verdict flips.
 */
export async function watchHookFile(
  projectRoot: string,
  onChange: (installed: boolean) => void,
  intervalMs = 500,
): Promise<HookWatcher> {
  const file = join(projectRoot, HOOK_FILE_PATH);
  let installed = await readHookInstalled(projectRoot);
  let closed = false;
  const listener = (): void => {
    void readHookInstalled(projectRoot).then((next) => {
      if (closed || next === installed) return;
      installed = next;
      onChange(next);
    });
  };
  watchFile(file, { interval: intervalMs, persistent: false }, listener);
  return {
    installed: () => installed,
    close() {
      closed = true;
      unwatchFile(file, listener);
    },
  };
}
