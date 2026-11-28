import { startVillage } from '../server/start.js';

export async function run(args: string[]): Promise<void> {
  const village = await startVillage({ open: !args.includes('--no-open') });
  const stop = (): void => {
    void village.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
