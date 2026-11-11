import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LOCAL_ACCOUNT,
  DEFAULT_SMOKE_CASTS,
  UsageError,
  parseRevealOptions,
  parseSmokeOptions,
} from '../src/options.ts';

const GAME = '0x5fbdb2315678afecb367f032d93f642f64180aa3';

describe('parseRevealOptions', () => {
  it('reads a recorded season', () => {
    expect(parseRevealOptions(['--season', 'showcase', '--network', 'sepolia'])).toEqual({
      network: 'sepolia',
      target: { kind: 'season', season: 'showcase' },
      localAccount: DEFAULT_LOCAL_ACCOUNT.reveal,
      maxSteps: undefined,
    });
  });

  it('reads a game address and a step limit', () => {
    const options = parseRevealOptions([
      '--network',
      'localhost',
      `--game=${GAME}`,
      '--max-steps',
      '3',
      '--local-account',
      '4',
    ]);
    expect(options.target).toEqual({
      kind: 'game',
      game: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    });
    expect(options.maxSteps).toBe(3);
    expect(options.localAccount).toBe(4);
  });

  it('refuses incomplete or contradictory command lines', () => {
    const cases = [
      ['--season', 'live'],
      ['--network', 'mainnet', '--season', 'live'],
      ['--network', 'sepolia'],
      ['--network', 'sepolia', '--season', 'live', '--game', GAME],
      ['--network', 'sepolia', '--season', 'Live Season'],
      ['--network', 'sepolia', '--game', '0x1234'],
      ['--network', 'sepolia', '--season', 'live', '--max-steps', '0'],
      ['--network', 'sepolia', '--season', 'live', '--max-steps', '2.5'],
      ['--network', 'sepolia', '--season', 'live', '--local-account', '1'],
      ['--network', 'sepolia', '--season', 'live', '--private-key', '0xabc'],
      ['--network', 'sepolia', '--season', 'live', 'extra'],
    ];
    for (const argv of cases) {
      expect(() => parseRevealOptions(argv), argv.join(' ')).toThrow(UsageError);
    }
  });
});

describe('parseSmokeOptions', () => {
  it('defaults to the whole flow with the default budget', () => {
    expect(parseSmokeOptions(['--network', 'sepolia', '--game', GAME])).toMatchObject({
      network: 'sepolia',
      casts: DEFAULT_SMOKE_CASTS,
      until: 'buy',
      fastClock: false,
      localAccount: DEFAULT_LOCAL_ACCOUNT.smoke,
    });
  });

  it('reads the budget, the last stage, and the fast clock of the local node', () => {
    expect(
      parseSmokeOptions([
        '--network',
        'localhost',
        '--season',
        'dev',
        '--casts',
        '45',
        '--until',
        'cast',
        '--fast-clock',
      ]),
    ).toMatchObject({ casts: 45, until: 'cast', fastClock: true });
  });

  it('keeps the fast clock away from Sepolia', () => {
    expect(() =>
      parseSmokeOptions(['--network', 'sepolia', '--game', GAME, '--fast-clock']),
    ).toThrow(/local node only/);
  });

  it('refuses a budget beyond the shore cells and an unknown stage', () => {
    expect(() =>
      parseSmokeOptions(['--network', 'sepolia', '--game', GAME, '--casts', '81']),
    ).toThrow(UsageError);
    expect(() =>
      parseSmokeOptions(['--network', 'sepolia', '--game', GAME, '--until', 'scan']),
    ).toThrow(/--until/);
  });
});
