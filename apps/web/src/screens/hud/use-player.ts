import { useQuery } from '@tanstack/react-query';
import type { PrivateKeyAccount } from 'viem/accounts';

import { PLAYER_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { loadSessionAccount } from '../../chain/session-account.ts';

/** The public profile of a wallet in the open season, read again every few seconds. */
export function usePlayerProfile(wallet: `0x${string}`) {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: ['player', instance.game, wallet],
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
