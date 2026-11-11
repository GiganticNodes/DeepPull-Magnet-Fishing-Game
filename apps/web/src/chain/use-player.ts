import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { PrivateKeyAccount } from 'viem/accounts';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { loadSessionAccount } from './session-account.ts';

/**
 * Query keys of everything that a gameplay transaction can change for the player. Each key is
 * the first element of the query keys that start with it.
 */
export const PLAYER_QUERY_KEYS = [
  'player',
  'coins-handle',
  'cargo-handles',
  'pending-purchase',
  'session-gas',
  'chain-clock',
  'record-book',
  'events',
  'scan-charges',
  'missions',
  'roster',
  'reveal',
] as const;

/** The detector charges of the player now, and when the next one arrives (public). */
export function useScanCharges(wallet: `0x${string}`) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: ['scan-charges', instance.game, wallet],
    queryFn: async () => {
      const [charges, nextChargeAt] = await client.read('scanChargesOf', [wallet]);
      return { charges, nextChargeAt: Number(nextChargeAt) };
    },
    refetchInterval: PLAYER_REFRESH_MS,
  });
}

/** Reads the state of the player again. Call it after every transaction of the player. */
export function usePlayerRefresh(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await Promise.all(
      PLAYER_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
  }, [queryClient]);
}

/** The query key of a wallet's public profile, to look at the query without observing it. */
export function playerQueryKey(game: string, wallet: `0x${string}`) {
  return ['player', game, wallet] as const;
}

/** The public profile of a wallet in the open season, read again every few seconds. */
export function usePlayerProfile(wallet: `0x${string}`) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: playerQueryKey(instance.game, wallet),
    queryFn: () => client.read('getPlayer', [wallet]),
    refetchInterval: PLAYER_REFRESH_MS,
  });
}

export type PlayerProfile = NonNullable<ReturnType<typeof usePlayerProfile>['data']>;

export type SessionStatus =
  /** The browser holds the key the contract accepts. */
  | { readonly kind: 'ready'; readonly account: PrivateKeyAccount }
  /** The browser holds no key, another key, or an expired one: the wallet has to set one. */
  | { readonly kind: 'missing' }
  | { readonly kind: 'loading' };

/**
 * Whether the session key in this browser is the one the contract accepts for the wallet.
 *
 * @param profile The public profile, which names the authorized key and its expiry.
 * @param nowSeconds The current chain time.
 */
export function useSessionStatus(
  wallet: `0x${string}`,
  profile: PlayerProfile | undefined,
  nowSeconds: number,
): SessionStatus {
  const { instance, sessionStore } = useGame();
  const stored = useQuery({
    queryKey: ['session-account', instance.chainId, instance.game, wallet],
    queryFn: async () =>
      (await loadSessionAccount(sessionStore, {
        chainId: instance.chainId,
        game: instance.game,
        wallet,
      })) ?? null,
    // The private key stays out of the query cache once nothing shows it.
    gcTime: 0,
  });

  if (stored.isPending || profile === undefined) return { kind: 'loading' };
  const account = stored.data;
  if (!account) return { kind: 'missing' };
  const authorized =
    account.address.toLowerCase() === profile.sessionKey.toLowerCase() &&
    Number(profile.sessionExpiry) > nowSeconds;
  return authorized ? { kind: 'ready', account } : { kind: 'missing' };
}
