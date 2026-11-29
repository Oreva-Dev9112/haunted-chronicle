/**
 * `haunted-chronicle init [--dir <path>] [--relative]`: writes the Kiro hook and MCP files (req 8.1, 16.8).
 * All merge decisions come from `init-merge.ts`; this file only reads and writes files.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseInitArgs } from './args.js';
import { currentCliPath, HOOK_FILE, MCP_FILE } from './config.js';
import { mergeHookFile, mergeMcpConfig, resolveCommandForm, type MergeResult } from './init-merge.js';

interface Plan {
  file: string;
  path: string;
  existed: boolean;
  result: Extract<MergeResult, { ok: true }>;
}

function readIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function run(args: string[]): number {
  const parsed = parseInitArgs(args);
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n`);
    return 1;
  }
  const target = resolve(parsed.dir ?? process.cwd());
  let isDir = false;
  try {
    isDir = statSync(target).isDirectory();
  } catch {
    // reported below
  }
  if (!isDir) {
    process.stderr.write(`--dir "${target}" does not exist or is not a directory\n`);
    return 1;
  }

  const form = resolveCommandForm(currentCliPath(), process.platform, { relative: parsed.relative });
  const specs = [
    { file: HOOK_FILE, merge: mergeHookFile },
    { file: MCP_FILE, merge: mergeMcpConfig },
  ];

  // Read and merge both files first, so an invalid file stops everything before any write.
  const plans: Plan[] = [];
  const errors: string[] = [];
  for (const spec of specs) {
    const path = join(target, spec.file);
    let existing: string | null;
    try {
      existing = readIfExists(path);
    } catch (err) {
      errors.push(`${spec.file} cannot be read: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const result = spec.merge(existing, form);
    if (!result.ok) errors.push(result.error);
    else plans.push({ file: spec.file, path, existed: existing !== null, result });
  }
  if (errors.length > 0) {
    for (const e of errors) process.stderr.write(`${e}\n`);
    process.stderr.write('Nothing was written. Fix the file above and run init again.\n');
    return 1;
  }

  for (const plan of plans) {
    if (!plan.result.changed) {
      process.stdout.write(`unchanged  ${plan.file}\n`);
      continue;
    }
    writeAtomic(plan.path, plan.result.text);
    process.stdout.write(`${plan.existed ? 'updated  ' : 'created  '}  ${plan.file}\n`);
  }
  return 0;
}
