import { parseSiweMessage } from 'viem/siwe';
import { describe, expect, it } from 'vitest';

import {
  CACHE_KEY_MESSAGE_TITLE,
  SIGN_IN_STATEMENT,
  SIGN_IN_VALID_MS,
  cacheKeyMessage,
  signInMessage,
} from './messages.ts';

const WALLET = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const GAME = '0x00000000000000000000000000000000000000AA';
const PAGE = { host: 'deeppull.example', origin: 'https://deeppull.example', pathname: '/play' };
const ISSUED = new Date('2026-12-14T10:00:00.000Z');

describe('signInMessage', () => {
  it('builds an EIP-4361 message for the wallet, chain, and page', () => {
    const message = signInMessage({
      address: WALLET,
      chainId: 11155111,
      page: PAGE,
      issuedAt: ISSUED,
      nonce: 'abc123DEF456',
    });
    const lines = message.split('\n');
    expect(lines[0]).toBe('deeppull.example wants you to sign in with your Ethereum account:');
    // The address is checksummed, as EIP-4361 requires.
    expect(lines[1]).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    expect(message).toContain(`\n\n${SIGN_IN_STATEMENT}\n\n`);
    expect(message).toContain('\nURI: https://deeppull.example/play\n');
    expect(message).toContain('\nVersion: 1\n');
    expect(message).toContain('\nChain ID: 11155111\n');
    expect(message).toContain('\nNonce: abc123DEF456\n');
    expect(message).toContain('\nIssued At: 2026-12-14T10:00:00.000Z');
    expect(message).toContain(
      `\nExpiration Time: ${new Date(ISSUED.getTime() + SIGN_IN_VALID_MS).toISOString()}`,
    );

    const parsed = parseSiweMessage(message);
    expect(parsed.domain).toBe('deeppull.example');
    expect(parsed.chainId).toBe(11155111);
    expect(parsed.uri).toBe('https://deeppull.example/play');
  });

  it('keeps the statement on one line, as EIP-4361 requires', () => {
    expect(SIGN_IN_STATEMENT).not.toMatch(/\n/);
  });

  it('never carries a query or a fragment of the page', () => {
    const message = signInMessage({
      address: WALLET,
      chainId: 1,
      page: { ...PAGE, pathname: '/' },
      issuedAt: ISSUED,
    });
    expect(message).toContain('\nURI: https://deeppull.example/\n');
    expect(message).not.toContain('#');
    expect(message).not.toContain('?');
  });

  it('draws a new nonce for every message', () => {
    const one = signInMessage({ address: WALLET, chainId: 1, page: PAGE, issuedAt: ISSUED });
    const two = signInMessage({ address: WALLET, chainId: 1, page: PAGE, issuedAt: ISSUED });
    expect(parseSiweMessage(one).nonce).not.toBe(parseSiweMessage(two).nonce);
  });
});

describe('cacheKeyMessage', () => {
  it('names the version, the chain, the game, and the wallet, in lower case', () => {
    const message = cacheKeyMessage({
      chainId: 11155111,
      game: GAME,
      wallet: WALLET.toUpperCase(),
    });
    const lines = message.split('\n');
    expect(lines.slice(0, 4)).toEqual([
      CACHE_KEY_MESSAGE_TITLE,
      'Chain ID: 11155111',
      `Game: ${GAME.toLowerCase()}`,
      `Wallet: ${WALLET.toUpperCase().toLowerCase()}`,
    ]);
    expect(CACHE_KEY_MESSAGE_TITLE).toBe('Deep Pull sealed cache v1');
  });

  it('is the same for the same owner, whatever the letter case, and differs per owner', () => {
    const owner = { chainId: 11155111, game: GAME, wallet: WALLET };
    expect(cacheKeyMessage(owner)).toBe(
      cacheKeyMessage({ ...owner, game: GAME.toLowerCase(), wallet: WALLET.toUpperCase() }),
    );
    expect(cacheKeyMessage(owner)).not.toBe(cacheKeyMessage({ ...owner, chainId: 1 }));
  });
});
