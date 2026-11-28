import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Validates: Requirements 5.2, 21.9

const CORE_DIR = fileURLToPath(new URL('../src/core', import.meta.url));

const NODE_BUILTINS = [
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants',
  'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2',
  'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode',
  'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys', 'timers', 'tls',
  'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
];

export function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(full);
  }
  return out;
}

/** Replaces comments with spaces (keeping newlines) and string contents are left intact. */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && n === '*') {
      out += '  '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      out += '  '; i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      out += c; i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') { out += src[i++]; }
        if (i < src.length) out += src[i++];
      }
      if (i < src.length) { out += src[i++]; }
    } else {
      out += c; i++;
    }
  }
  return out;
}

const FORBIDDEN_CODE: { name: string; re: RegExp }[] = [
  { name: 'Date.now', re: /\bDate\s*\.\s*now\b/ },
  { name: 'new Date(', re: /\bnew\s+Date\s*\(/ },
  { name: 'performance.now', re: /\bperformance\s*\.\s*now\b/ },
  { name: 'Math.random', re: /\bMath\s*\.\s*random\b/ },
  { name: 'process.', re: /\bprocess\s*\./ },
];

export function forbiddenModule(spec: string): boolean {
  if (spec.startsWith('node:')) return true;
  if (/^(react|react-dom|three)(\/|$)/.test(spec)) return true;
  if (spec.startsWith('@react-three/')) return true;
  const root = spec.split('/')[0] ?? '';
  return NODE_BUILTINS.includes(root);
}

const IMPORT_RES = [
  /\bimport\s+(?:[^'"()]*?\bfrom\s*)?['"]([^'"]+)['"]/g,
  /\bexport\s+[^'"();]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

export function findViolations(source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  for (const re of IMPORT_RES) {
    for (const m of code.matchAll(re)) {
      if (forbiddenModule(m[1]!)) found.push(`import of "${m[1]}"`);
    }
  }
  for (const { name, re } of FORBIDDEN_CODE) {
    if (re.test(code)) found.push(`use of ${name}`);
  }
  return found;
}

describe('core purity', () => {
  it('src/core files import nothing impure and read no clock, randomness, or process', () => {
    const problems: string[] = [];
    for (const file of listSourceFiles(CORE_DIR)) {
      for (const v of findViolations(readFileSync(file, 'utf8'))) {
        problems.push(`${relative(CORE_DIR, file)}: ${v}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('detector flags forbidden imports and calls', () => {
    const bad = [
      `import fs from 'fs';`,
      `import { join } from "node:path";`,
      `import React from 'react';`,
      `import * as T from 'three';`,
      `import { Canvas } from '@react-three/fiber';`,
      `export * from 'child_process';`,
      `const m = await import('os');`,
      `const t = Date.now();`,
      `const d = new Date(0);`,
      `const p = performance.now();`,
      `const r = Math.random();`,
      `const e = process.env.X;`,
    ];
    for (const src of bad) expect(findViolations(src), src).not.toEqual([]);
  });

  it('detector ignores comments and allows pure imports', () => {
    const ok = [
      `// Date.now() and import fs from 'fs'`,
      `/* new Date( Math.random process. */ const a = 1;`,
      `import type { Snapshot } from './types';`,
      `import { x } from "@core/hash";`,
      `const preprocess = 1; const s = 'a';`,
    ];
    for (const src of ok) expect(findViolations(src), src).toEqual([]);
  });
});
