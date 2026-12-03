#!/usr/bin/env node
// Checks that the demo build only uses URLs under its base (default `/`, requirement 19.1).
// Usage: DEMO_BASE=/ node scripts/check-demo-base.mjs [dir]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const base = process.env.DEMO_BASE || '/';
const dir = process.argv[2] || 'dist/demo';
const problems = [];

function walk(d) {
  return readdirSync(d).flatMap((name) => {
    const p = join(d, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Root-relative: starts with one `/` (not `//`) and not with the base.
// Exception: same-origin Vercel Web Analytics, root-relative `/_vercel/insights/...` (Vercel build only).
const vercelInsights = (url) => url.startsWith('/_vercel/insights/');
const bad = (url) => url.startsWith('/') && !url.startsWith('//') && !url.startsWith(base) && !vercelInsights(url);
// Cross-origin: an absolute or protocol-relative URL in an HTML/CSS reference (JS strings are skipped: libraries hold doc links).
const crossOrigin = (url) => /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url);
// In JS, only quoted strings that look like asset paths, to skip regex literals, comments and "/".
const assetLike = (url) => /^\/\w/.test(url) && /(\.\w+($|[?#])|models\/|assets\/|fonts\/|recording)/.test(url);

if (!existsSync(dir)) {
  console.error(`check-demo-base: ${dir} does not exist; run npm run build:demo first`);
  process.exit(1);
}

const files = walk(dir);
for (const file of files.filter((f) => /\.(html|js|css)$/.test(f))) {
  const text = readFileSync(file, 'utf8');
  const urls = [];
  for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/g)) urls.push(m[1]);
  for (const m of text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) urls.push(m[1]);
  if (file.endsWith('.js')) {
    for (const m of text.matchAll(/(["'`])(\/[^"'`\s\\]*)\1/g)) if (assetLike(m[2])) urls.push(m[2]);
  }
  for (const url of new Set(urls)) if (bad(url)) problems.push(`${relative(dir, file)}: ${url}`);
  if (!file.endsWith('.js')) {
    for (const url of new Set(urls)) if (crossOrigin(url)) problems.push(`${relative(dir, file)}: cross-origin ${url}`);
  }
}

const voiceIds = ['sick-1', 'sick-2', 'sick-3', 'scared-1', 'scared-2', 'scared-3', 'tombstone', 'secret'];
for (const required of ['index.html', 'models/kit.glb', ...voiceIds.map((id) => `audio/voice/${id}.mp3`), 'audio/sfx/zap-1.mp3', 'audio/sfx/scream.mp3', 'audio/sfx/rain.mp3', 'audio/sfx/thunder.mp3']) {
  if (!existsSync(join(dir, required))) problems.push(`missing file: ${required}`);
}

// A standalone recording JSON is not needed: Vite bundles src/demo/recording.json into the JS.
// So check that some JS chunk carries the recording data instead.
const hasRecording = files
  .filter((f) => f.endsWith('.js'))
  .some((f) => /\bframes\b/.test(readFileSync(f, 'utf8')) && /projectName/.test(readFileSync(f, 'utf8')));
if (!hasRecording) problems.push('missing recording: no JS bundle contains the recording frames');

if (problems.length > 0) {
  console.error(`check-demo-base: ${problems.length} problem(s) in ${dir} (base ${base}):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-demo-base: ok (${files.length} files in ${dir}, base ${base})`);
