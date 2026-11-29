/**
 * Pure merge logic for `haunted-chronicle init` (req 8.1, 16.8).
 *
 * No file or process access: callers pass in text and paths and write the result themselves.
 */
import { HOOK_FILE, MCP_FILE, MCP_SERVER_NAME, shellQuote, type HookDefinition } from './config.js';

export const HOOK_NAME = 'Haunted Chronicle prompt signal';
export const NPX_PACKAGE = 'github:Oreva-Dev9112/haunted-chronicle';

/** The program and leading arguments that start the CLI; a subcommand is appended by the caller. */
export interface CommandForm {
  command: string;
  args: string[];
}

export interface ResolveOptions {
  /** Write `node ./dist/cli.js` for a repository that builds the tool itself. */
  relative?: boolean;
}

export type MergeResult = { ok: true; text: string; changed: boolean } | { ok: false; error: string };

export function resolveCommandForm(argv1: string, platform: string, options: ResolveOptions = {}): CommandForm {
  if (options.relative === true) return { command: 'node', args: ['./dist/cli.js'] };
  const inNpxCache = (platform === 'win32' ? argv1.replace(/\\/g, '/') : argv1).split('/').includes('_npx');
  if (inNpxCache) return { command: 'npx', args: ['--yes', NPX_PACKAGE] };
  return { command: 'node', args: [argv1] };
}

function quote(value: string): string {
  if (/^[\w@%+=:,./\\-]+$/.test(value)) return value;
  // Windows-style paths (drive letter or backslashes) get double quotes, everything else POSIX quoting.
  return /^[A-Za-z]:[\\/]/.test(value) || value.includes('\\') ? `"${value.replace(/"/g, '\\"')}"` : shellQuote(value);
}

function commandLine(form: CommandForm, subcommand: string): string {
  return [form.command, ...form.args.map(quote), subcommand].join(' ');
}

export function buildHookDefinition(form: CommandForm): HookDefinition {
  return {
    version: 'v1',
    hooks: [
      {
        name: HOOK_NAME,
        trigger: 'UserPromptSubmit',
        action: { type: 'command', command: commandLine(form, 'hook') },
      },
    ],
  };
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

function parseObject(file: string, text: string): { ok: true; value: Json } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!isObject(parsed)) return { ok: false, error: `${file} must contain a JSON object at the top level` };
  return { ok: true, value: parsed };
}

export function mergeHookFile(existingText: string | null, form: CommandForm): MergeResult {
  const [hook] = buildHookDefinition(form).hooks;
  if (existingText === null) return { ok: true, text: serialize(buildHookDefinition(form)), changed: true };

  const parsed = parseObject(HOOK_FILE, existingText);
  if (!parsed.ok) return parsed;
  const root = parsed.value;
  if (root.hooks !== undefined && !Array.isArray(root.hooks)) {
    return { ok: false, error: `${HOOK_FILE}: "hooks" must be an array` };
  }
  const hooks: unknown[] = root.hooks ?? [];
  if (hooks.some((h) => isObject(h) && h.name === HOOK_NAME)) {
    return { ok: true, text: existingText, changed: false };
  }
  const merged: Json = { ...root, hooks: [...hooks, hook] };
  if (merged.version === undefined) merged.version = 'v1';
  return { ok: true, text: serialize(merged), changed: true };
}

export function mergeMcpConfig(existingText: string | null, form: CommandForm): MergeResult {
  const entry = { command: form.command, args: [...form.args, 'mcp'] };
  if (existingText === null) {
    return { ok: true, text: serialize({ mcpServers: { [MCP_SERVER_NAME]: entry } }), changed: true };
  }

  const parsed = parseObject(MCP_FILE, existingText);
  if (!parsed.ok) return parsed;
  const root = parsed.value;
  if (root.mcpServers !== undefined && !isObject(root.mcpServers)) {
    return { ok: false, error: `${MCP_FILE}: "mcpServers" must be an object` };
  }
  const servers: Json = root.mcpServers ?? {};
  if (Object.prototype.hasOwnProperty.call(servers, MCP_SERVER_NAME)) {
    return { ok: true, text: existingText, changed: false };
  }
  return { ok: true, text: serialize({ ...root, mcpServers: { ...servers, [MCP_SERVER_NAME]: entry } }), changed: true };
}
