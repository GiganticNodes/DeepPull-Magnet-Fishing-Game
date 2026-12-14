import type { Address, Hex } from 'viem';
import { create } from 'zustand';

import type { CloudBackend } from './backend.ts';
import { cacheKeyMessage, signInMessage, type CacheOwner, type SignInPage } from './messages.ts';
import { openSealedCache, type SealedHandleCache, type UnlockOutcome } from './sealed-cache.ts';

/**
 * The session of "Sync across devices" (docs/adr/0024-hybrid-supabase.md). Turning it on takes
 * two signatures of the player's wallet, both after a click: the sign-in with Ethereum message
 * for Supabase Auth, then the fixed message whose signature derives the sealed cache key. The
 * session key never signs either. The auth session (a token, no game data) is kept by
 * supabase-js; the cache key and the clear values stay in memory only, so after a reload the
 * player unlocks the cache again with one signature.
 *
 * Every step is best effort: a refusal or a failure leaves the game exactly as it was.
 */

/**
 * - `off`: no project is configured; the control is hidden.
 * - `signedOut`: sync is off in this browser.
 * - `signingIn`: waiting for the wallet or the server.
 * - `signedIn`: sync is on for `wallet`.
 * - `error`: the last try failed; `problem` says why. Sync is off.
 */
export type CloudPhase = 'off' | 'signedOut' | 'signingIn' | 'signedIn' | 'error';

/** The sealed cache of a signed in wallet: locked until its key is derived in this tab. */
export type CacheLock = 'locked' | 'unlocking' | 'unlocked';

/** Why the last step did not finish, for the settings text. */
export type CloudProblem =
  /** The wallet did not sign the sign-in message. */
  | 'declined'
  /** The server did not sign the wallet in. */
  | 'unreachable'
  /** The wallet did not sign the cache key message. */
  | 'cacheDeclined';

export interface CloudState {
  readonly phase: CloudPhase;
  /** The signed in wallet, lower case. */
  readonly wallet: Hex | undefined;
  readonly cache: CacheLock;
  /** Which signature the wallet is asked for while signing in: 1 or 2. */
  readonly signature: 1 | 2 | undefined;
  readonly problem: CloudProblem | undefined;
  /** How the last unlock went. */
  readonly unlocked: UnlockOutcome | undefined;
  /** The open sealed cache, only while `cache` is `unlocked`. */
  readonly sealed: SealedHandleCache | undefined;
}

/** Signs a message with the player's wallet (never the session key). */
export type SignWithWallet = (message: string) => Promise<Hex>;

/** Who signs in, and with what. */
export interface SignInRequest {
  /** The connected wallet. */
  readonly wallet: Address;
  readonly chainId: number;
  /** The game contract of the open season instance. */
  readonly game: Address;
  readonly sign: SignWithWallet;
}

export interface CloudSessionOptions {
  readonly page: () => SignInPage;
  readonly now?: () => Date;
  /** How long the server may take to sign in, in ms. */
  readonly signInTimeoutMs?: number;
  /** Debounce of the sealed cache saves (tests shorten it). */
  readonly sealDebounceMs?: number;
}

export interface CloudSession {
  readonly store: ReturnType<typeof createCloudStore>;
  /** Reads the stored auth session: signed in or out. Never asks the wallet. */
  readonly restore: () => Promise<void>;
  /** Turns sync on: the sign-in signature, then the cache key signature. */
  readonly enable: (request: SignInRequest) => Promise<void>;
  /** Unlocks the sealed cache of the signed in wallet with one signature. */
  readonly unlock: (request: SignInRequest) => Promise<void>;
  /** Turns sync off in this browser: signs out and forgets the key and the values. */
  readonly disable: () => Promise<void>;
  /**
   * The connected wallet changed: another wallet signs the session out; no wallet locks the
   * cache. `undefined` means wagmi is still connecting, which changes nothing.
   */
  readonly walletChanged: (wallet: Address | null | undefined) => void;
  /** Stops listening to the auth session. */
  readonly dispose: () => void;
}

const SIGNED_OUT: CloudState = {
  phase: 'signedOut',
  wallet: undefined,
  cache: 'locked',
  signature: undefined,
  problem: undefined,
  unlocked: undefined,
  sealed: undefined,
};

const OFF: CloudState = { ...SIGNED_OUT, phase: 'off' };

function createCloudStore(initial: CloudState) {
  return create<CloudState>()(() => initial);
}

/** Thrown when the server takes longer than its time. */
class TimeoutError extends Error {
  override readonly name = 'TimeoutError';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError('The sync service did not answer in time.'));
    }, ms);
  });
  return Promise.race([promise, expired]).finally(() => {
    clearTimeout(timer);
  });
}

function lower(address: string): Hex {
  return address.toLowerCase() as Hex;
}

/** The session of a project; `backend` undefined gives the `off` session. */
export function createCloudSession(
  backend: CloudBackend | undefined,
  options: CloudSessionOptions,
): CloudSession {
  const store = createCloudStore(backend === undefined ? OFF : SIGNED_OUT);
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.signInTimeoutMs ?? 30_000;
  // Each enable, unlock, or sign out bumps the attempt: a late answer of an older one is dropped.
  let attempt = 0;
  // The wallet of the sign-in on its way.
  let signingWallet: Hex | undefined;

  const lockCache = (): void => {
    store.getState().sealed?.close();
    store.setState({ cache: 'locked', sealed: undefined, unlocked: undefined });
  };

  const signedOut = (problem?: CloudProblem): void => {
    store.getState().sealed?.close();
    store.setState({
      ...SIGNED_OUT,
      phase: problem === undefined ? 'signedOut' : 'error',
      problem,
    });
  };

  const signOutQuietly = async (): Promise<void> => {
    attempt += 1;
    signedOut();
    try {
      await backend?.signOut();
    } catch {
      // The local session is gone either way once supabase-js gives up.
    }
  };

  const stopListening = backend?.onSignedOut(() => {
    if (store.getState().phase === 'signedIn') signedOut();
  });

  const unlockWith = async (request: SignInRequest, mine: number): Promise<void> => {
    if (backend === undefined) return;
    const owner: CacheOwner = {
      chainId: request.chainId,
      game: lower(request.game),
      wallet: lower(request.wallet),
    };
    store.setState({ cache: 'unlocking', signature: 2, problem: undefined });
    let signature: Hex;
    try {
      signature = await request.sign(cacheKeyMessage(owner));
    } catch {
      if (mine === attempt) {
        store.setState({ cache: 'locked', signature: undefined, problem: 'cacheDeclined' });
      }
      return;
    }
    try {
      const { cache, outcome } = await openSealedCache(
        backend,
        owner,
        signature,
        options.sealDebounceMs,
      );
      if (mine !== attempt || store.getState().phase !== 'signedIn') {
        cache.close();
        return;
      }
      store.getState().sealed?.close();
      store.setState({ cache: 'unlocked', sealed: cache, unlocked: outcome, signature: undefined });
    } catch {
      if (mine === attempt) {
        store.setState({ cache: 'locked', signature: undefined, problem: 'cacheDeclined' });
      }
    }
  };

  return {
    store,
    async restore() {
      if (backend === undefined) return;
      const mine = attempt;
      try {
        const wallet = await backend.sessionWallet();
        if (mine !== attempt || store.getState().phase !== 'signedOut') return;
        if (wallet !== undefined) store.setState({ phase: 'signedIn', wallet, cache: 'locked' });
      } catch {
        // No stored session can be read: sync stays off.
      }
    },
    async enable(request) {
      if (backend === undefined) return;
      attempt += 1;
      const mine = attempt;
      signingWallet = lower(request.wallet);
      store.getState().sealed?.close();
      store.setState({ ...SIGNED_OUT, phase: 'signingIn', signature: 1 });
      const message = signInMessage({
        address: request.wallet,
        chainId: request.chainId,
        page: options.page(),
        issuedAt: now(),
      });
      let signature: Hex;
      try {
        signature = await request.sign(message);
      } catch {
        if (mine === attempt) signedOut('declined');
        return;
      }
      // Stopped meanwhile (another wallet, a disconnect): the signature is never sent.
      if (mine !== attempt) return;
      let wallet: Hex | undefined;
      try {
        wallet = await withTimeout(backend.signIn(message, signature), timeoutMs);
      } catch {
        if (mine === attempt) signedOut('unreachable');
        return;
      }
      if (mine !== attempt) {
        // The player connected another wallet meanwhile: this session must not stay.
        if (store.getState().phase !== 'signingIn' && store.getState().phase !== 'signedIn') {
          await backend.signOut().catch(() => undefined);
        }
        return;
      }
      const expected = lower(request.wallet);
      if (wallet !== undefined && wallet !== expected) {
        // The server named another wallet: never sync this player's data into it.
        await signOutQuietly();
        store.setState({ phase: 'error', problem: 'unreachable' });
        return;
      }
      store.setState({
        phase: 'signedIn',
        wallet: expected,
        cache: 'locked',
        signature: undefined,
      });
      await unlockWith(request, mine);
    },
    async unlock(request) {
      const state = store.getState();
      if (backend === undefined || state.phase !== 'signedIn') return;
      if (state.wallet !== lower(request.wallet) || state.cache === 'unlocking') return;
      attempt += 1;
      await unlockWith(request, attempt);
    },
    async disable() {
      if (backend === undefined) return;
      const sealed = store.getState().sealed;
      // What is waiting to be saved is sealed before the key goes.
      await sealed?.flush();
      await signOutQuietly();
    },
    walletChanged(wallet) {
      const state = store.getState();
      if (wallet === undefined) return;
      if (wallet === null) {
        // A sign-in on its way stops; a signed in wallet keeps its session, without the key.
        if (state.phase === 'signingIn') {
          void signOutQuietly();
        } else if (state.cache !== 'locked') {
          attempt += 1;
          lockCache();
        }
        return;
      }
      const other = (signed: Hex | undefined): boolean =>
        signed !== undefined && signed !== lower(wallet);
      if (state.phase === 'signingIn' ? other(signingWallet) : other(state.wallet)) {
        void signOutQuietly();
      }
    },
    dispose() {
      stopListening?.();
    },
  };
}
