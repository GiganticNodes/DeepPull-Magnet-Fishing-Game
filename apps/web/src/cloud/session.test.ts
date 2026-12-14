import { parseSiweMessage } from 'viem/siwe';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import type { CloudBackend, SealedRow } from './backend.ts';
import { CACHE_KEY_MESSAGE_TITLE } from './messages.ts';
import { createCloudSession, type SignInRequest } from './session.ts';

/** Hardhat's well-known test keys 1 and 2: public knowledge, worthless on any real network. */
const PLAYER = privateKeyToAccount(
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
);
const OTHER = privateKeyToAccount(
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
);
const GAME: Address = '0x00000000000000000000000000000000000000aa';
const CHAIN = 11155111;
const PAGE = { host: 'deeppull.example', origin: 'https://deeppull.example', pathname: '/' };

function lower(address: string): Hex {
  return address.toLowerCase() as Hex;
}

/** A Supabase project in memory: Web3 sign-in, one session, one sealed row. */
function fakeBackend() {
  let wallet: Hex | undefined;
  let sealed: SealedRow | undefined;
  const signedOutListeners = new Set<() => void>();
  const signIn = vi.fn<CloudBackend['signIn']>(async (message, signature) => {
    const parsed = parseSiweMessage(message);
    const address = parsed.address;
    if (address === undefined) throw new Error('bad message');
    const valid = await PLAYER.signMessage({ message }).then((expected) => expected === signature);
    const validOther = await OTHER.signMessage({ message }).then(
      (expected) => expected === signature,
    );
    if (!valid && !validOther) throw new Error('bad signature');
    wallet = lower(address);
    return wallet;
  });
  const backend: CloudBackend = {
    signIn,
    signOut: vi.fn(() => {
      wallet = undefined;
      return Promise.resolve();
    }),
    sessionWallet: vi.fn(() => Promise.resolve(wallet)),
    onSignedOut: (listener) => {
      signedOutListeners.add(listener);
      return () => signedOutListeners.delete(listener);
    },
    readPrefs: vi.fn(() => Promise.resolve([])),
    writePrefs: vi.fn(() => Promise.resolve()),
    readSealed: vi.fn(() => Promise.resolve(sealed)),
    writeSealed: vi.fn((_wallet, _place, row: SealedRow) => {
      sealed = row;
      return Promise.resolve();
    }),
  };
  return {
    backend,
    signIn,
    setWallet: (next: Hex | undefined) => {
      wallet = next;
    },
    endElsewhere: () => {
      wallet = undefined;
      for (const listener of signedOutListeners) listener();
    },
  };
}

/** A wallet that signs what it is asked, recording the messages; `refuse` rejects instead. */
function wallet(account = PLAYER) {
  const messages: string[] = [];
  let refuse: ((message: string) => boolean) | undefined;
  const sign = vi.fn((message: string): Promise<Hex> => {
    messages.push(message);
    if (refuse?.(message) === true) return Promise.reject(new Error('User rejected the request.'));
    return account.signMessage({ message });
  });
  const request: SignInRequest = { wallet: account.address, chainId: CHAIN, game: GAME, sign };
  return {
    request,
    sign,
    messages,
    refuseWhen: (rule: (message: string) => boolean) => {
      refuse = rule;
    },
  };
}

let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method),
  );
});

afterEach(() => {
  // Nothing of the sync ever reaches the console: no message, signature, or value.
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('createCloudSession', () => {
  it('is off without a project, and does nothing', async () => {
    const session = createCloudSession(undefined, { page: () => PAGE });
    expect(session.store.getState().phase).toBe('off');
    const player = wallet();
    await session.enable(player.request);
    expect(player.sign).not.toHaveBeenCalled();
    expect(session.store.getState().phase).toBe('off');
  });

  it('signs in with a SIWE message, then unlocks the cache with the second signature', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    const player = wallet();
    const phases: string[] = [];
    session.store.subscribe((state) => phases.push(`${state.phase}/${state.cache}`));

    await session.enable(player.request);

    expect(player.messages).toHaveLength(2);
    const siwe = parseSiweMessage(player.messages[0] ?? '');
    expect(siwe.address?.toLowerCase()).toBe(lower(PLAYER.address));
    expect(siwe.chainId).toBe(CHAIN);
    expect(siwe.domain).toBe(PAGE.host);
    expect(player.messages[1]?.startsWith(CACHE_KEY_MESSAGE_TITLE)).toBe(true);
    expect(fake.signIn).toHaveBeenCalledWith(player.messages[0], expect.stringMatching(/^0x/));

    const state = session.store.getState();
    expect(state.phase).toBe('signedIn');
    expect(state.wallet).toBe(lower(PLAYER.address));
    expect(state.cache).toBe('unlocked');
    expect(state.unlocked).toBe('fresh');
    expect(state.sealed?.belongsTo({ chainId: CHAIN, game: GAME, wallet: PLAYER.address })).toBe(
      true,
    );
    expect(phases).toContain('signingIn/locked');
    expect(phases).toContain('signedIn/unlocking');
  });

  it('stays off when the wallet refuses the sign-in, and asks for nothing more', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    const player = wallet();
    player.refuseWhen(() => true);
    await session.enable(player.request);
    expect(player.sign).toHaveBeenCalledTimes(1);
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(session.store.getState()).toMatchObject({ phase: 'error', problem: 'declined' });
  });

  it('reports an unreachable service without repeating what it said', async () => {
    const fake = fakeBackend();
    fake.signIn.mockRejectedValueOnce(new Error('server said 0xsecret'));
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    await session.enable(wallet().request);
    const state = session.store.getState();
    expect(state).toMatchObject({ phase: 'error', problem: 'unreachable', wallet: undefined });
    expect(JSON.stringify({ ...state, sealed: undefined })).not.toContain('secret');
  });

  it('times out a sign-in the server never answers', async () => {
    vi.useFakeTimers();
    const fake = fakeBackend();
    fake.signIn.mockImplementationOnce(() => new Promise<never>(() => undefined));
    const session = createCloudSession(fake.backend, { page: () => PAGE, signInTimeoutMs: 1_000 });
    const enabling = session.enable(wallet().request);
    await vi.advanceTimersByTimeAsync(1_000);
    await enabling;
    expect(session.store.getState()).toMatchObject({ phase: 'error', problem: 'unreachable' });
    vi.useRealTimers();
  });

  it('stays signed in with a locked cache when the second signature is refused, then unlocks', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    const player = wallet();
    player.refuseWhen((message) => message.startsWith(CACHE_KEY_MESSAGE_TITLE));
    await session.enable(player.request);
    expect(session.store.getState()).toMatchObject({
      phase: 'signedIn',
      cache: 'locked',
      problem: 'cacheDeclined',
    });

    player.refuseWhen(() => false);
    await session.unlock(player.request);
    expect(session.store.getState()).toMatchObject({ cache: 'unlocked', problem: undefined });
    expect(player.sign).toHaveBeenCalledTimes(3);
  });

  it('restores a stored session with a locked cache, without asking the wallet', async () => {
    const fake = fakeBackend();
    fake.setWallet(lower(PLAYER.address));
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    await session.restore();
    expect(session.store.getState()).toMatchObject({
      phase: 'signedIn',
      wallet: lower(PLAYER.address),
      cache: 'locked',
    });
  });

  it('signs out when another wallet connects, and only locks the cache on a disconnect', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    await session.enable(wallet().request);
    const sealed = session.store.getState().sealed;
    sealed?.write(new Map<Hex, bigint>([[`0x${'1'.repeat(64)}`, 5n]]));

    // Still connecting: nothing changes.
    session.walletChanged(undefined);
    expect(session.store.getState().cache).toBe('unlocked');

    session.walletChanged(null);
    expect(session.store.getState()).toMatchObject({ phase: 'signedIn', cache: 'locked' });
    // The closed cache forgot its values.
    expect(sealed?.read([`0x${'1'.repeat(64)}`]).size).toBe(0);

    session.walletChanged(PLAYER.address);
    expect(session.store.getState().phase).toBe('signedIn');

    session.walletChanged(OTHER.address);
    await vi.waitFor(() => {
      expect(fake.backend.signOut).toHaveBeenCalledTimes(1);
    });
    expect(session.store.getState()).toMatchObject({ phase: 'signedOut', wallet: undefined });
  });

  it('drops a sign-in that finishes after another wallet connected', async () => {
    const fake = fakeBackend();
    let answer: ((wallet: Hex) => void) | undefined;
    fake.signIn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    const player = wallet();
    const enabling = session.enable(player.request);
    await vi.waitFor(() => {
      expect(answer).toBeDefined();
    });
    session.walletChanged(OTHER.address);
    answer?.(lower(PLAYER.address));
    await enabling;
    expect(session.store.getState().phase).toBe('signedOut');
    expect(player.sign).toHaveBeenCalledTimes(1);
    expect(fake.backend.signOut).toHaveBeenCalledTimes(2);
  });

  it('refuses a session the server opened for another wallet', async () => {
    const fake = fakeBackend();
    fake.signIn.mockResolvedValueOnce(lower(OTHER.address));
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    await session.enable(wallet().request);
    expect(session.store.getState()).toMatchObject({ phase: 'error', wallet: undefined });
    expect(fake.backend.signOut).toHaveBeenCalled();
  });

  it('turns off: saves what is pending, signs out, and forgets the key', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE, sealDebounceMs: 60_000 });
    await session.enable(wallet().request);
    const sealed = session.store.getState().sealed;
    sealed?.write(new Map<Hex, bigint>([[`0x${'2'.repeat(64)}`, 9n]]));
    await session.disable();
    expect(fake.backend.writeSealed).toHaveBeenCalledTimes(1);
    expect(fake.backend.signOut).toHaveBeenCalledTimes(1);
    expect(session.store.getState()).toMatchObject({
      phase: 'signedOut',
      cache: 'locked',
      sealed: undefined,
    });
  });

  it('follows a sign-out from another tab', async () => {
    const fake = fakeBackend();
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    await session.enable(wallet().request);
    fake.endElsewhere();
    expect(session.store.getState()).toMatchObject({ phase: 'signedOut', sealed: undefined });
  });
  it('stops a sign-in on its way when the wallet disconnects', async () => {
    const fake = fakeBackend();
    let answer: ((signature: Hex) => void) | undefined;
    const player = wallet();
    player.sign.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const session = createCloudSession(fake.backend, { page: () => PAGE });
    const enabling = session.enable(player.request);
    session.walletChanged(null);
    answer?.('0x00');
    await enabling;
    expect(session.store.getState().phase).toBe('signedOut');
    // Neither the signature goes to the server nor is the second one asked for.
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(player.sign).toHaveBeenCalledTimes(1);
  });
});
