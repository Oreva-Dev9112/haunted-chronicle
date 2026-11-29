/**
 * `haunted-chronicle config hook | mcp`: prints the Kiro configuration snippets (req 8.1, 16.8).
 *
 * Both snippets run `node <absolute path to dist/cli.js> <subcommand>`, which avoids `npx`
 * start-up latency in the hook (design, "Bin and subcommands").
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export const HOOK_FILE = '.kiro/hooks/haunted-chronicle.json';
export const MCP_FILE = '.kiro/settings/mcp.json';
export const MCP_SERVER_NAME = 'haunted-chronicle';

const CONFIG_USAGE = [
  'Usage: haunted-chronicle config <hook|mcp>',
  '',
  `  hook  Print the Kiro Prompt Submit hook definition for ${HOOK_FILE}`,
  `  mcp   Print the Kiro MCP server snippet for ${MCP_FILE}`,
  '',
].join('\n');

/** Quotes a path for a POSIX shell command line when it contains anything but safe characters. */
export function shellQuote(value: string): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface HookDefinition {
  version: 'v1';
  hooks: Array<{
    name: string;
    trigger: 'UserPromptSubmit';
    action: { type: 'command'; command: string };
  }>;
}

export function hookDefinition(cliPath: string): HookDefinition {
  return {
    version: 'v1',
    hooks: [
      {
        name: 'Haunted Chronicle prompt signal',
        trigger: 'UserPromptSubmit',
        action: { type: 'command', command: `node ${shellQuote(cliPath)} hook` },
      },
    ],
  };
}

export interface McpSnippet {
  mcpServers: Record<string, { command: string; args: string[] }>;
}

export function mcpSnippet(cliPath: string): McpSnippet {
  return { mcpServers: { [MCP_SERVER_NAME]: { command: 'node', args: [cliPath, 'mcp'] } } };
}

/** Absolute path of the running bin entry (`dist/cli.js`), with npm's bin symlink resolved. */
export function currentCliPath(): string {
  const entry = resolve(process.argv[1] ?? 'dist/cli.js');
  try {
    return realpathSync(entry);
  } catch {
    return entry;
  }
}

export function run(args: string[]): number {
  const [which, ...rest] = args;
  if ((which !== 'hook' && which !== 'mcp') || rest.length > 0) {
    process.stderr.write(which === undefined ? CONFIG_USAGE : `Unknown config target: ${args.join(' ')}\n\n${CONFIG_USAGE}`);
    return 1;
  }
  const cliPath = currentCliPath();
  const snippet = which === 'hook' ? hookDefinition(cliPath) : mcpSnippet(cliPath);
  process.stdout.write(JSON.stringify(snippet, null, 2) + '\n');
  return 0;
}
