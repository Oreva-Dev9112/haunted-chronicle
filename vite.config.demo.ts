import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const outDir = fileURLToPath(new URL('./dist/demo', import.meta.url));

// Demo-only output tweaks: an empty .nojekyll for GitHub Pages, and no stray .DS_Store from public/.
function demoPagesOutput(): Plugin {
  const removeDsStore = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (name === '.DS_Store') rmSync(p);
      else if (statSync(p).isDirectory()) removeDsStore(p);
    }
  };
  return {
    name: 'demo-pages-output',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' });
    },
    closeBundle() {
      removeDsStore(outDir);
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('./src/demo', import.meta.url)),
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  // GitHub Pages project site: https://oreva-dev9112.github.io/haunted-chronicle/
  base: process.env.DEMO_BASE || '/haunted-chronicle/',
  resolve: { alias: { '@core': fileURLToPath(new URL('./src/core', import.meta.url)) } },
  // Vercel Web Analytics only on Vercel builds (Vercel sets VERCEL=1); false elsewhere, so the branch is dropped.
  // __HC_DEMO__ is true only here: it removes the localhost-only `?rain=` checking flag (state/rainOverride.ts) from the demo bundle.
  define: { __VERCEL_ANALYTICS__: JSON.stringify(process.env.VERCEL === '1'), __HC_DEMO__: 'true' },
  plugins: [demoPagesOutput()],
  build: {
    outDir,
    emptyOutDir: true,
  },
});
