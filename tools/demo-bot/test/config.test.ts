import { describe, expect, it } from 'vitest';

import { ConfigError, DEFAULT_LOCAL_RPC_URL, parseConfig } from '../src/config.ts';

const KEY_A = `0x${'a1'.repeat(32)}`;
const KEY_B = `0x${'b2'.repeat(32)}`;
const KEY_C = `0x${'c3'.repeat(32)}`;

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
    throw error;
  }
  throw new Error('Expected a ConfigError.');
}

describe('parseConfig', () => {
  it('plays the live season on Sepolia by default', () => {
    const config = parseConfig({ BOT_PRIVATE_KEYS: KEY_A, BOT_TARGETS: 'rope' }, []);
    expect(config).toEqual({
      network: 'sepolia',
      rpcUrl: undefined,
      season: 'live',
      wallets: [{ key: KEY_A, target: 'rope' }],
      fastForward: false,
      statusOnly: false,
    });
  });

  it('pairs each key with its target, or one target with every key', () => {
    const keys = `${KEY_A}, ${KEY_B} ,${KEY_C}`;
    const paired = parseConfig(
      { BOT_PRIVATE_KEYS: keys, BOT_TARGETS: 'rope,heavyTruck,craneDetector3' },
      [],
    );
    expect(paired.wallets.map((wallet) => wallet.target)).toEqual([
      'rope',
      'heavyTruck',
      'craneDetector3',
    ]);
    const shared = parseConfig({ BOT_PRIVATE_KEYS: keys, BOT_TARGETS: 'heavyTruck' }, []);
    expect(shared.wallets.map((wallet) => wallet.target)).toEqual([
      'heavyTruck',
      'heavyTruck',
      'heavyTruck',
    ]);
  });

  it('refuses a malformed key without repeating it', () => {
    const secretish = '0xdeadbeef';
    const message = messageOf(() =>
      parseConfig({ BOT_PRIVATE_KEYS: `${KEY_A},${secretish}`, BOT_TARGETS: 'rope' }, []),
    );
    expect(message).toBe('BOT_PRIVATE_KEYS entry 2 is not a 0x prefixed 32 byte hex key.');
    expect(message).not.toContain(secretish);
  });

  it('refuses the same key twice, whatever its case', () => {
    expect(
      messageOf(() =>
        parseConfig(
          {
            BOT_PRIVATE_KEYS: `${KEY_A},${KEY_A.toUpperCase().replace('0X', '0x')}`,
            BOT_TARGETS: 'rope',
          },
          [],
        ),
      ),
    ).toBe('BOT_PRIVATE_KEYS entries 1 and 2 are the same key.');
  });

  it('needs keys and targets, one target per key or one for all', () => {
    expect(messageOf(() => parseConfig({ BOT_TARGETS: 'rope' }, []))).toContain('BOT_PRIVATE_KEYS');
    expect(messageOf(() => parseConfig({ BOT_PRIVATE_KEYS: KEY_A }, []))).toContain('BOT_TARGETS');
    expect(
      messageOf(() =>
        parseConfig(
          { BOT_PRIVATE_KEYS: `${KEY_A},${KEY_B},${KEY_C}`, BOT_TARGETS: 'rope,rope' },
          [],
        ),
      ),
    ).toContain('2 stages for 3 wallets');
    expect(
      messageOf(() => parseConfig({ BOT_PRIVATE_KEYS: KEY_A, BOT_TARGETS: 'crane' }, [])),
    ).toContain('entry 1 is not one of rope, heavyTruck, craneDetector3');
  });

  it('refuses fast forward on any network but the local node', () => {
    const base = { BOT_PRIVATE_KEYS: KEY_A, BOT_TARGETS: 'rope' };
    expect(messageOf(() => parseConfig(base, ['--fast-forward']))).toContain('refused');
    expect(messageOf(() => parseConfig({ ...base, BOT_FAST_FORWARD: '1' }, []))).toContain(
      'refused',
    );
    const local = parseConfig({ ...base, BOT_NETWORK: 'localhost', BOT_SEASON: 'dev' }, [
      '--fast-forward',
    ]);
    expect(local).toMatchObject({
      network: 'localhost',
      rpcUrl: DEFAULT_LOCAL_RPC_URL,
      season: 'dev',
      fastForward: true,
    });
  });

  it('reads the RPC endpoint of the network it plays', () => {
    const base = { BOT_PRIVATE_KEYS: KEY_A, BOT_TARGETS: 'rope' };
    expect(
      parseConfig({ ...base, SEPOLIA_RPC_URL: 'https://rpc.example/v1', LOCAL_RPC_URL: 'x' }, [])
        .rpcUrl,
    ).toBe('https://rpc.example/v1');
    expect(
      parseConfig({ ...base, BOT_NETWORK: 'localhost', LOCAL_RPC_URL: 'http://127.0.0.1:8552' }, [])
        .rpcUrl,
    ).toBe('http://127.0.0.1:8552');
    expect(messageOf(() => parseConfig({ ...base, SEPOLIA_RPC_URL: 'not a url' }, []))).toBe(
      'SEPOLIA_RPC_URL is not a URL.',
    );
  });

  it('refuses an unknown network, flag value, or option', () => {
    const base = { BOT_PRIVATE_KEYS: KEY_A, BOT_TARGETS: 'rope' };
    expect(messageOf(() => parseConfig({ ...base, BOT_NETWORK: 'mainnet' }, []))).toContain(
      'BOT_NETWORK',
    );
    expect(messageOf(() => parseConfig({ ...base, BOT_FAST_FORWARD: 'yes' }, []))).toBe(
      'BOT_FAST_FORWARD must be 1 or 0.',
    );
    expect(messageOf(() => parseConfig(base, ['--turbo']))).toContain('Unknown option --turbo');
    expect(parseConfig(base, ['--status']).statusOnly).toBe(true);
  });
});
