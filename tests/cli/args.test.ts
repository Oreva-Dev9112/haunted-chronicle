import { describe, expect, it } from 'vitest';
import { COMMANDS, parseCli, parseInitArgs, parsePort, parseStartArgs, USAGE } from '../../src/cli/args';

describe('parseCli', () => {
  it.each([[['--help']], [['-h']], [['help']], [['start', '--help']], [['mcp', '-h']], [['--no-open', '--help']]])(
    'treats %j as help',
    (argv) => {
      expect(parseCli(argv)).toEqual({ kind: 'help' });
    },
  );

  it('defaults to start with no arguments or a leading flag', () => {
    expect(parseCli([])).toEqual({ kind: 'run', command: 'start', args: [] });
    expect(parseCli(['--no-open'])).toEqual({ kind: 'run', command: 'start', args: ['--no-open'] });
  });

  it('passes the remaining arguments to the subcommand', () => {
    expect(parseCli(['start', '--port', '4391'])).toEqual({
      kind: 'run',
      command: 'start',
      args: ['--port', '4391'],
    });
    expect(parseCli(['hook'])).toEqual({ kind: 'run', command: 'hook', args: [] });
  });

  it('reports an unknown subcommand', () => {
    expect(parseCli(['bogus'])).toEqual({ kind: 'unknown', name: 'bogus' });
  });
});

describe('USAGE', () => {
  it('lists every subcommand and the start options', () => {
    for (const c of COMMANDS) expect(USAGE).toMatch(new RegExp(`^  ${c} `, 'm'));
    expect(USAGE).toContain('--port <n>');
    expect(USAGE).toContain('--no-open');
  });
});

describe('parseStartArgs', () => {
  it('parses --port in both forms and --no-open', () => {
    expect(parseStartArgs([])).toEqual({ ok: true, open: true });
    expect(parseStartArgs(['--port', '4391', '--no-open'])).toEqual({ ok: true, open: false, port: 4391 });
    expect(parseStartArgs(['--port=1'])).toEqual({ ok: true, open: true, port: 1 });
    expect(parseStartArgs(['--port', '65535'])).toEqual({ ok: true, open: true, port: 65535 });
    expect(parseStartArgs(['--fresh', '--no-open'])).toEqual({ ok: true, open: false, fresh: true });
  });

  it.each([['0'], ['65536'], ['-1'], ['80.5'], ['abc'], [''], ['1e3']])('rejects port %j', (raw) => {
    expect(parseStartArgs(['--port', raw])).toMatchObject({ ok: false });
    expect(parsePort(raw)).toBeUndefined();
  });

  it('rejects a missing port value and unknown options', () => {
    expect(parseStartArgs(['--port'])).toMatchObject({ ok: false, error: expect.stringContaining('needs a value') });
    expect(parseStartArgs(['--verbose'])).toMatchObject({ ok: false, error: expect.stringContaining('--verbose') });
  });
});

describe('parseInitArgs', () => {
  it('defaults to the current directory and the absolute form', () => {
    expect(parseInitArgs([])).toEqual({ ok: true, relative: false });
  });
  it('reads --dir, --dir= and --relative', () => {
    expect(parseInitArgs(['--dir', 'a/b', '--relative'])).toEqual({ ok: true, dir: 'a/b', relative: true });
    expect(parseInitArgs(['--dir=x'])).toEqual({ ok: true, dir: 'x', relative: false });
  });
  it('rejects a missing --dir value and unknown options', () => {
    expect(parseInitArgs(['--dir'])).toMatchObject({ ok: false, error: expect.stringContaining('needs a value') });
    expect(parseInitArgs(['--force'])).toMatchObject({ ok: false, error: expect.stringContaining('--force') });
  });
});
