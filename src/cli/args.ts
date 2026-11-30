/** Pure argument parsing for the `haunted-chronicle` bin. No I/O, so it can be unit tested. */

export const COMMANDS = ['start', 'mcp', 'hook', 'record', 'config', 'init'] as const;
export type CommandName = (typeof COMMANDS)[number];

const DESCRIPTIONS: Record<CommandName, string> = {
  start: 'Start the village server for this project and print its URL (default)',
  mcp: 'Run the MCP server over stdio (talks to the running village server)',
  hook: 'Send the prompt signal to the running village (for the Kiro Prompt Submit hook)',
  record: 'Record a session from the running village for the hosted demo',
  config: 'Print the MCP and hook configuration for Kiro',
  init: 'Write the Kiro MCP and hook configuration into this project',
};

export const USAGE = [
  'Usage: haunted-chronicle [command] [options]',
  '',
  'Commands:',
  ...COMMANDS.map((c) => `  ${c.padEnd(8)}${DESCRIPTIONS[c]}`),
  '',
  'Start options:',
  '  --port <n>  Bind 127.0.0.1:<n> (1-65535). Fails if the port is busy.',
  '              Without --port the default 4173 is tried, then the next free port.',
  '  --no-open   Do not open the village in the browser',
  '  --fresh     Ignore the saved story (.haunted/state.json) and start cozy',
  '',
  'Init options:',
  '  --dir <path>  Write the Kiro files into <path> instead of the current directory',
  '  --relative    Write `node ./dist/cli.js` commands (for a repository that builds the tool)',
  '',
  'Record options:',
  '  --out <path>         Write the Recording JSON to <path> (required)',
  '  --duration <seconds> Stop after <seconds>; otherwise stop with Ctrl+C',
  '',
  'Other options:',
  '  -h, --help  Show this help (also: haunted-chronicle help, <command> --help)',
  '',
].join('\n');

export type CliAction =
  | { kind: 'help' }
  | { kind: 'unknown'; name: string }
  | { kind: 'run'; command: CommandName; args: string[] };

const isHelpFlag = (a: string): boolean => a === '--help' || a === '-h';

function isCommand(name: string): name is CommandName {
  return (COMMANDS as readonly string[]).includes(name);
}

/** Decides what the bin does. A leading flag (or no argument) means `start`. */
export function parseCli(argv: readonly string[]): CliAction {
  const [first, ...rest] = argv;
  if (first === 'help') return { kind: 'help' };
  const implicitStart = first === undefined || first.startsWith('-');
  const command = implicitStart ? 'start' : first;
  const args = implicitStart ? [...argv] : rest;
  if (args.some(isHelpFlag)) return { kind: 'help' };
  if (!isCommand(command)) return { kind: 'unknown', name: command };
  return { kind: 'run', command, args };
}

export type StartArgs =
  | { ok: true; open: boolean; port?: number; fresh?: true }
  | { ok: false; error: string };

/** Parses a port string: a decimal integer in 1..65535, or undefined. */
export function parsePort(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return n >= 1 && n <= 65535 ? n : undefined;
}

/** Parses `start` options: `--port <n>`, `--port=<n>`, `--no-open`, `--fresh`. */
export function parseStartArgs(args: readonly string[]): StartArgs {
  let open = true;
  let port: number | undefined;
  let fresh = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--no-open') {
      open = false;
    } else if (arg === '--fresh') {
      fresh = true;
    } else if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg === '--port' ? args[++i] : arg.slice('--port='.length);
      const parsed = parsePort(raw);
      if (parsed === undefined) {
        return {
          ok: false,
          error:
            raw === undefined
              ? '--port needs a value (an integer from 1 to 65535)'
              : `Invalid port "${raw}": expected an integer from 1 to 65535`,
        };
      }
      port = parsed;
    } else {
      return { ok: false, error: `Unknown option for start: ${arg}` };
    }
  }
  return { ok: true, open, ...(port === undefined ? {} : { port }), ...(fresh ? { fresh: true as const } : {}) };
}

export type InitArgs =
  | { ok: true; dir?: string; relative: boolean }
  | { ok: false; error: string };

/** Parses `init` options: `--dir <path>`, `--dir=<path>`, `--relative`. */
export function parseInitArgs(args: readonly string[]): InitArgs {
  let dir: string | undefined;
  let relative = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--relative') {
      relative = true;
    } else if (arg === '--dir' || arg.startsWith('--dir=')) {
      const raw = arg === '--dir' ? args[++i] : arg.slice('--dir='.length);
      if (raw === undefined || raw === '') return { ok: false, error: '--dir needs a value (a directory path)' };
      dir = raw;
    } else {
      return { ok: false, error: `Unknown option for init: ${arg}` };
    }
  }
  return dir === undefined ? { ok: true, relative } : { ok: true, dir, relative };
}

export type RecordArgs =
  | { ok: true; out: string; durationMs?: number }
  | { ok: false; error: string };

/** Parses `record` options: `--out <path>` (required) and `--duration <seconds>`, each also as `--x=v`. */
export function parseRecordArgs(args: readonly string[]): RecordArgs {
  let out: string | undefined;
  let durationMs: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--out' || arg.startsWith('--out=')) {
      const raw = arg === '--out' ? args[++i] : arg.slice('--out='.length);
      if (raw === undefined || raw === '') return { ok: false, error: '--out needs a value (a file path)' };
      out = raw;
    } else if (arg === '--duration' || arg.startsWith('--duration=')) {
      const raw = arg === '--duration' ? args[++i] : arg.slice('--duration='.length);
      const n = raw !== undefined && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
      if (!(n > 0)) {
        return {
          ok: false,
          error:
            raw === undefined
              ? '--duration needs a value (a positive number of seconds)'
              : `Invalid duration "${raw}": expected a positive number of seconds`,
        };
      }
      durationMs = Math.round(n * 1000);
    } else {
      return { ok: false, error: `Unknown option for record: ${arg}` };
    }
  }
  if (out === undefined) return { ok: false, error: 'record needs --out <path>' };
  return durationMs === undefined ? { ok: true, out } : { ok: true, out, durationMs };
}
