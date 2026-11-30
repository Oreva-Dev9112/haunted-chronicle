// Reads and writes `.haunted/state.json` (req 8.9). Saves are debounced, atomic (temp file +
// rename), and flushed on clean shutdown. The file holds only `PersistedStory` fields.
import { randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseStory, printStory, type PersistedStory } from "@core/persisted";
import { ensureHauntedDir, HAUNTED_DIR } from "./haunted-dir";

export const STATE_FILE = `${HAUNTED_DIR}/state.json`;
export const SAVE_DEBOUNCE_MS = 500;

export function statePath(projectRoot: string): string {
  return join(projectRoot, STATE_FILE);
}

/**
 * Loads the saved story for `projectRoot` (canonical). Returns null when there is none, or when it
 * is unreadable, invalid, or for another project; the last two are noted through `note`.
 */
export async function loadStory(projectRoot: string, note: (line: string) => void): Promise<PersistedStory | null> {
  let text: string;
  try {
    text = await readFile(statePath(projectRoot), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      note(`Haunted Chronicle: ignoring ${STATE_FILE}: unreadable (${(err as Error).message})`);
    }
    return null;
  }
  const parsed = parseStory(text);
  if ("error" in parsed) {
    note(`Haunted Chronicle: ignoring ${STATE_FILE}: ${parsed.error}`);
    return null;
  }
  if (parsed.story.projectRoot !== projectRoot) {
    note(`Haunted Chronicle: ignoring ${STATE_FILE}: saved for another project (${parsed.story.projectRoot})`);
    return null;
  }
  return parsed.story;
}

export async function writeStory(projectRoot: string, story: PersistedStory): Promise<void> {
  const dir = await ensureHauntedDir(projectRoot);
  const tmp = join(dir, `state.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, printStory(story), "utf8");
    await rename(tmp, statePath(projectRoot));
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export interface StorySaver {
  /** Schedules a save of the story returned by `get` after the debounce. */
  schedule(): void;
  /** Writes a pending save now and waits for any write in progress. */
  flush(): Promise<void>;
}

/** Debounced saver. Writes are serialized; a failed write is reported through `note`. */
export function storySaver(
  projectRoot: string,
  get: () => PersistedStory,
  note: (line: string) => void,
  debounceMs = SAVE_DEBOUNCE_MS,
): StorySaver {
  let timer: NodeJS.Timeout | undefined;
  let chain: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => {
    timer = undefined;
    const story = get();
    chain = chain.then(() =>
      writeStory(projectRoot, story).catch((err: Error) => note(`Haunted Chronicle: could not save ${STATE_FILE}: ${err.message}`)),
    );
    return chain;
  };
  return {
    schedule() {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => void save(), debounceMs);
      timer.unref();
    },
    async flush() {
      if (timer !== undefined) {
        clearTimeout(timer);
        await save();
      } else {
        await chain;
      }
    },
  };
}
