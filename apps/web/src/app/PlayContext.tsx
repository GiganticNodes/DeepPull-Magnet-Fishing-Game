import { createContext, use } from 'react';
import type { PrivateKeyAccount } from 'viem/accounts';

import type { PlayerProfile } from '../chain/use-player.ts';

/** A registered player with a valid session key: everything the game screens act for. */
export interface Play {
  /** The wallet of the player. Encrypted values are granted to it and to nobody else. */
  readonly wallet: `0x${string}`;
  /** The session account that sends the gameplay transactions. It holds gas money only. */
  readonly account: PrivateKeyAccount;
  /** The public profile of the player, read again every few seconds. */
  readonly profile: PlayerProfile;
}

export const PlayContext = createContext<Play | undefined>(undefined);

/** The player the screens act for. Only components below the game board may ask for it. */
export function usePlay(): Play {
  const play = use(PlayContext);
  if (play === undefined) throw new Error('usePlay was called outside the game board.');
  return play;
}
