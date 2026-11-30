import { startVillage } from '../server/start.js';
import { parseStartArgs, USAGE } from './args.js';

export async function run(args: string[]): Promise<number> {
  const parsed = parseStartArgs(args);
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n\n${USAGE}`);
    return 1;
  }
  let village;
  try {
    // An explicit --port is strict; only the default port falls through to the next free one (req 1.4).
    village = await startVillage({
      open: parsed.open,
      ...(parsed.fresh ? { fresh: true } : {}),
      ...(parsed.port === undefined ? {} : { port: parsed.port, strictPort: true }),
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE' && parsed.port !== undefined) {
      process.stderr.write(
        `Port ${parsed.port} on 127.0.0.1 is already in use. Stop the process using it, choose another --port, or omit --port to use the next free port.\n`,
      );
      return 1;
    }
    throw err;
  }
  // A live server already exists for this project: its URL was printed, nothing else to do (req 1.6).
  if (village.kind === 'existing') {
    if (parsed.port !== undefined && parsed.port !== village.port) {
      process.stderr.write(`--port ${parsed.port} ignored: this project's village is already running on port ${village.port}.\n`);
    }
    return 0;
  }
  // Clean shutdown closes the server and removes .haunted/server.json if it is still ours (req 23.1).
  const stop = (): void => {
    void village.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return 0;
}
