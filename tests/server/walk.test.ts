// Feature: haunted-chronicle, Scanner walk (task 3.1)
// **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6, 2.7**
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fc from 'fast-check';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { walkProject, capFiles, groupByFolder, MAX_FILES } from '../../src/server/scanner/walk';

let root: string;

function put(rel: string, content = 'x'): void {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'hc-walk-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('walkProject', () => {
  it('excludes .gitignore matches, .git, node_modules and .haunted, and sorts paths', async () => {
    put('.gitignore', 'dist/\n*.log\n');
    put('src/b.ts');
    put('src/a.ts');
    put('dist/out.js');
    put('debug.log');
    put('.git/HEAD');
    put('node_modules/pkg/index.js');
    put('sub/node_modules/pkg/index.js');
    put('.haunted/test-results.json');
    put('.haunted/server.json');
    put('README.md');
    const r = await walkProject(root);
    expect(r.files.map((f) => f.path)).toEqual(['.gitignore', 'README.md', 'src/a.ts', 'src/b.ts']);
    expect(r.omittedFileCount).toBe(0);
  });

  it('applies nested .gitignore files relative to their folder', async () => {
    put('pkg/.gitignore', 'gen.ts\n');
    put('pkg/gen.ts');
    put('pkg/keep.ts');
    put('gen.ts');
    const r = await walkProject(root);
    expect(r.files.map((f) => f.path)).toEqual(['gen.ts', 'pkg/.gitignore', 'pkg/keep.ts']);
  });

  it('caps at 300 and reports the omitted count', async () => {
    for (let i = 0; i < 305; i++) put(`f/${String(i).padStart(3, '0')}.ts`);
    const r = await walkProject(root);
    expect(r.files).toHaveLength(MAX_FILES);
    expect(r.omittedFileCount).toBe(5);
    expect(r.files[0].path).toBe('f/000.ts');
    expect(r.files[299].path).toBe('f/299.ts');
  });
});

describe('capFiles / groupByFolder', () => {
  it('gives identical results for any listing order', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-c]{1,2}(\/[a-c]{1,2}){0,2}$/), { maxLength: 40 }),
        fc.nat({ max: 50 }),
        fc.integer(),
        (paths, max, seed) => {
          const shuffled = [...paths].sort((a, b) => ((a.length * 31 + seed) % 7) - ((b.length * 17 + seed) % 7));
          expect(capFiles(shuffled, max)).toEqual(capFiles(paths, max));
          expect([...groupByFolder(shuffled)]).toEqual([...groupByFolder(paths)]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('groups files by parent folder', () => {
    const g = groupByFolder(['src/b.ts', 'a.ts', 'src/a.ts', 'src/x/c.ts']);
    expect([...g]).toEqual([
      ['', ['a.ts']],
      ['src', ['src/a.ts', 'src/b.ts']],
      ['src/x', ['src/x/c.ts']],
    ]);
  });
});
