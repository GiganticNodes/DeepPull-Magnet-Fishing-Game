import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';

import { SHARED_LAKE_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import type { PlayerProfile } from './use-player.ts';

/** The public museum collection of a player, as `museumOf` returns it. */
export interface MuseumView {
  /** Bit `c` is set when the lakebed code `c` (1 to 100) is registered; 128 bits wide. */
  readonly itemMask: bigint;
  /** Bit `c - 101` is set when the content code `c` (101 to 124) is registered. */
  readonly contentMask: number;
  readonly points: number;
  /** When the points last rose: the earlier time wins a tie on the Curator board. */
  readonly pointsReachedAt: bigint;
}

/** One registered player with the public facts the boards and the museum show. */
export interface RosterEntry {
  readonly player: Address;
  /** Position in the registration order, starting at 0. */
  readonly order: number;
  readonly profile: PlayerProfile;
  readonly museum: MuseumView;
}

/** The first element of the query key of the roster, for a refresh after a move. */
export const ROSTER_QUERY_KEY = 'roster';

/**
 * Every registered player of the season in registration order, with their public profile and
 * museum. Public views only: no confidential value of anybody is read here (PRD 13.6).
 */
export function useRoster() {
  const { client, instance } = useGame();
  return useQuery({
    queryKey: [ROSTER_QUERY_KEY, instance.game],
    queryFn: async (): Promise<RosterEntry[]> => {
      const count = Number(await client.read('playerCount', []));
      const players = await Promise.all(
        Array.from({ length: count }, (_, index) => client.read('playerAt', [BigInt(index)])),
      );
      return Promise.all(
        players.map(async (player, order) => {
          const [profile, museum] = await Promise.all([
            client.read('getPlayer', [player]),
            client.read('museumOf', [player]),
          ]);
          return { player, order, profile, museum };
        }),
      );
    },
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
}
