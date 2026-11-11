import { useEffect } from 'react';

import type { GameNetwork } from '@deeppull/fhe-client';

import { useGame } from '../app/GameContext.tsx';
import type { GameClient } from './game-client.ts';
import {
  forgetSessionAccount,
  loadSessionAccount,
  retiredScope,
  type SessionKeyStore,
  type SessionScope,
} from './session-account.ts';
import { NothingToReturnError, returnUnusedGas } from './session-funds.ts';

/**
 * A session key that was replaced keeps its gas money until it sends it back. The browser keeps
 * the key under the retired scope until that worked, so a failed return can be tried again at
 * the next visit instead of losing the money with the key.
 */

export interface SweepInput {
  readonly network: GameNetwork;
  readonly client: GameClient;
  readonly sessionStore: SessionKeyStore;
  readonly scope: SessionScope;
}

/**
 * Sends the gas money of the retired key of a scope back to the wallet and forgets the key
 * once that worked, or once there is nothing worth sending. Any other failure keeps the key.
 *
 * @returns True when no retired key is left.
 */
export async function sweepRetiredKey(input: SweepInput): Promise<boolean> {
  const { network, client, sessionStore, scope } = input;
  const retired = retiredScope(scope);
  const account = await loadSessionAccount(sessionStore, retired);
  if (account === undefined) return true;
  try {
    await returnUnusedGas({ network, client, account, wallet: scope.wallet });
  } catch (error) {
    if (!(error instanceof NothingToReturnError)) return false;
  }
  await forgetSessionAccount(sessionStore, retired);
  return true;
}

/** Tries once per visit to bring the gas money of a retired key back. Never prompts the wallet. */
export function useRetiredKeySweep(wallet: `0x${string}`): void {
  const { network, client, instance, sessionStore } = useGame();
  useEffect(() => {
    const scope = { chainId: instance.chainId, game: instance.game, wallet };
    // Best effort: a failure keeps the key for the next visit and shows nothing.
    sweepRetiredKey({ network, client, sessionStore, scope }).catch(() => undefined);
  }, [network, client, sessionStore, instance.chainId, instance.game, wallet]);
}
