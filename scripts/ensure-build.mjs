// Builds the CLI and web app when dist/ is missing or older than its inputs (used by `npm run test:e2e`).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const inputs = ['src', 'public', 'package.json', 'tsup.config.ts', 'vite.config.web.ts', 'tsconfig.json'];
const outputs = ['dist/cli.js', 'dist/web/index.html'];

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const entry of readdirSync(path)) max = Math.max(max, newestMtime(join(path, entry)));
  return max;
}

const newestInput = Math.max(...inputs.map((p) => newestMtime(join(root, p))));
const stale = outputs.filter((p) => {
  const full = join(root, p);
  return !existsSync(full) || statSync(full).mtimeMs < newestInput;
});

if (stale.length === 0) {
  console.log('ensure-build: dist is current');
  process.exit(0);
}

console.log(`ensure-build: building (missing or stale: ${stale.join(', ')})`);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
for (const script of ['build:node', 'build:web']) {
  const r = spawnSync(npm, ['run', script], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
process.exit(0);
