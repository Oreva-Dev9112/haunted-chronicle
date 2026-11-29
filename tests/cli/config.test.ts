import { describe, expect, it } from 'vitest';
import { hookDefinition, mcpSnippet, shellQuote } from '../../src/cli/config';

describe('config snippets', () => {
  it('hook definition uses UserPromptSubmit and a node command action', () => {
    const def = hookDefinition('/opt/hc/dist/cli.js');
    expect(def).toEqual({
      version: 'v1',
      hooks: [
        {
          name: 'Haunted Chronicle prompt signal',
          trigger: 'UserPromptSubmit',
          action: { type: 'command', command: 'node /opt/hc/dist/cli.js hook' },
        },
      ],
    });
  });

  it('quotes a cli path with spaces in the hook command', () => {
    expect(hookDefinition("/Users/a b/it's/dist/cli.js").hooks[0]!.action.command).toBe(
      `node '/Users/a b/it'\\''s/dist/cli.js' hook`,
    );
  });

  it('mcp snippet runs node with the cli path and the mcp subcommand', () => {
    expect(mcpSnippet('/Users/a b/dist/cli.js')).toEqual({
      mcpServers: { 'haunted-chronicle': { command: 'node', args: ['/Users/a b/dist/cli.js', 'mcp'] } },
    });
  });

  it('leaves safe paths unquoted', () => {
    expect(shellQuote('/a/b-c_d.e/cli.js')).toBe('/a/b-c_d.e/cli.js');
  });
});
