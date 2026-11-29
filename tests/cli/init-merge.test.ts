import { describe, expect, it } from 'vitest';
import {
  buildHookDefinition,
  mergeHookFile,
  mergeMcpConfig,
  resolveCommandForm,
} from '../../src/cli/init-merge';

const abs = resolveCommandForm('/opt/hc/dist/cli.js', 'linux');

describe('resolveCommandForm', () => {
  it('uses the absolute path for a local build', () => {
    expect(abs).toEqual({ command: 'node', args: ['/opt/hc/dist/cli.js'] });
  });
  it('uses npx for an npx cache path', () => {
    expect(resolveCommandForm('/home/u/.npm/_npx/ab12/node_modules/x/dist/cli.js', 'linux')).toEqual({
      command: 'npx',
      args: ['--yes', 'github:Oreva-Dev9112/haunted-chronicle'],
    });
  });
  it('writes a relative path when asked', () => {
    expect(resolveCommandForm('/opt/hc/dist/cli.js', 'linux', { relative: true })).toEqual({
      command: 'node',
      args: ['./dist/cli.js'],
    });
  });
});

describe('hook merge', () => {
  it('builds the spec shape with a quoted path', () => {
    const def = buildHookDefinition(resolveCommandForm('/my dir/dist/cli.js', 'linux'));
    expect(def.hooks[0]?.action.command).toBe("node '/my dir/dist/cli.js' hook");
    expect(def.hooks[0]?.trigger).toBe('UserPromptSubmit');
  });
  it('creates, keeps others, and is idempotent', () => {
    const created = mergeHookFile(null, abs);
    expect(created).toMatchObject({ ok: true, changed: true });
    const existing = JSON.stringify({ extra: 1, hooks: [{ name: 'other' }] });
    const merged = mergeHookFile(existing, abs);
    if (!merged.ok) throw new Error(merged.error);
    const parsed = JSON.parse(merged.text);
    expect(parsed.extra).toBe(1);
    expect(parsed.hooks).toHaveLength(2);
    expect(merged.text.endsWith('}\n')).toBe(true);
    expect(mergeHookFile(merged.text, abs)).toEqual({ ok: true, text: merged.text, changed: false });
  });
  it('rejects invalid JSON and wrong shapes naming the file', () => {
    for (const bad of ['{nope', '[]', '{"hooks":{}}']) {
      const r = mergeHookFile(bad, abs);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain('.kiro/hooks/haunted-chronicle.json');
    }
  });
});

describe('mcp merge', () => {
  it('adds the server, keeps others, and is idempotent', () => {
    const existing = JSON.stringify({ foo: true, mcpServers: { other: { command: 'x' } } });
    const merged = mergeMcpConfig(existing, abs);
    if (!merged.ok) throw new Error(merged.error);
    const parsed = JSON.parse(merged.text);
    expect(parsed.foo).toBe(true);
    expect(parsed.mcpServers.other).toEqual({ command: 'x' });
    expect(parsed.mcpServers['haunted-chronicle']).toEqual({ command: 'node', args: ['/opt/hc/dist/cli.js', 'mcp'] });
    expect(mergeMcpConfig(merged.text, abs)).toEqual({ ok: true, text: merged.text, changed: false });
  });
  it('never replaces an existing haunted-chronicle server', () => {
    const existing = JSON.stringify({ mcpServers: { 'haunted-chronicle': { command: 'custom' } } });
    expect(mergeMcpConfig(existing, abs)).toEqual({ ok: true, text: existing, changed: false });
  });
  it('rejects wrong shapes naming the file', () => {
    const r = mergeMcpConfig('{"mcpServers":[]}', abs);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('.kiro/settings/mcp.json');
  });
});
