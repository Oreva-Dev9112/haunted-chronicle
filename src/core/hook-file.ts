// Pure check for the Kiro Prompt Submit hook file (`.kiro/hooks/haunted-chronicle.json`, req 8.1).
// The file read stays in `src/server`; only the verdict leaves the server, never the contents.

/** Path of the hook file relative to the project root, as written by `init` and `config hook`. */
export const HOOK_FILE_PATH = ".kiro/hooks/haunted-chronicle.json";

// A command that runs this tool's `hook` subcommand: `node <...>/cli.js hook`, `npx ... haunted-chronicle hook`,
// with an optionally quoted path before ` hook`.
const HOOK_COMMAND = /(?:haunted-chronicle|cli\.js)['"]?\s+hook\s*$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * True when `text` is a hook file holding a `UserPromptSubmit` command hook that runs the `hook`
 * subcommand. Never throws.
 */
export function isHauntedHookInstalled(text: string): boolean {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return false;
  }
  if (!isObject(root) || !Array.isArray(root.hooks)) return false;
  return root.hooks.some(
    (h) =>
      isObject(h) &&
      h.trigger === "UserPromptSubmit" &&
      isObject(h.action) &&
      h.action.type === "command" &&
      typeof h.action.command === "string" &&
      HOOK_COMMAND.test(h.action.command),
  );
}
