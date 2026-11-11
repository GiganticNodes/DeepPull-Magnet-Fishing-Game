import { createContext, use } from 'react';

import type { GameClient } from '../chain/game-client.ts';
import type { SessionKeyStore } from '../chain/session-account.ts';
import type { OpenSeason } from './season.ts';

/** The open season instance with the client that reads it and sends the session key's moves. */
export interface Game extends OpenSeason {
  readonly client: GameClient;
  /** Where the browser keeps the session keys. */
  readonly sessionStore: SessionKeyStore;
}

export const GameContext = createContext<Game | undefined>(undefined);

/** The open season instance. Only components below the providers may ask for it. */
export function useGame(): Game {
  const game = use(GameContext);
  if (game === undefined) throw new Error('useGame was called outside the game providers.');
  return game;
}
