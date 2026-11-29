#!/usr/bin/env node
import { parseCli, USAGE, type CommandName } from './args.js';

type Handler = { run: (args: string[]) => Promise<number | void> | number | void };

const handlers: Record<CommandName, () => Promise<Handler>> = {
  start: () => import('./start.js'),
  mcp: () => import('./mcp.js'),
  hook: () => import('./hook.js'),
  record: () => import('./record.js'),
  config: () => import('./config.js'),
  init: () => import('./init.js'),
};

export async function main(argv: string[]): Promise<number> {
  const action = parseCli(argv);
  if (action.kind === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (action.kind === 'unknown') {
    process.stderr.write(`Unknown command: ${action.name}\n\n${USAGE}`);
    return 1;
  }
  const mod = await handlers[action.command]();
  return (await mod.run(action.args)) ?? 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  },
);
