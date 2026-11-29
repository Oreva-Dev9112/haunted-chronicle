import { describe, expect, it } from 'vitest';
import { parseHookTarget } from '../../src/cli/hook';

describe('parseHookTarget', () => {
  it('reads port and pid from a published server.json', () => {
    const raw = JSON.stringify({ app: 'haunted-chronicle', pid: 4242, port: 4173, projectRoot: '/p', startedAt: 1 });
    expect(parseHookTarget(raw)).toEqual({ port: 4173, pid: 4242 });
  });

  it('accepts a file without a pid', () => {
    expect(parseHookTarget('{"port":5000}')).toEqual({ port: 5000 });
  });

  it.each([
    ['not json', '{'],
    ['empty', ''],
    ['array', '[]'],
    ['null', 'null'],
    ['starting server (port null)', '{"pid":1,"port":null}'],
    ['string port', '{"port":"4173"}'],
    ['port 0', '{"port":0}'],
    ['port too large', '{"port":70000}'],
    ['fractional port', '{"port":4173.5}'],
  ])('returns undefined for %s', (_name, raw) => {
    expect(parseHookTarget(raw)).toBeUndefined();
  });

  it('ignores a malformed pid instead of rejecting the file', () => {
    expect(parseHookTarget('{"port":4173,"pid":"x"}')).toEqual({ port: 4173 });
  });
});
