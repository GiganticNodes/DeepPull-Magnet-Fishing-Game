import { createGameZamaConfig } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ZamaProvider } from '@zama-fhe/react-sdk';
import { useState, type ReactNode } from 'react';
import { WagmiProvider } from 'wagmi';

import { createGameClient } from '../chain/game-client.ts';
import { CloudSync } from '../cloud/CloudSync.tsx';
import { indexedDbSessionKeyStore } from '../chain/session-account.ts';
import { GameContext, type Game } from './GameContext.tsx';
import type { JudgeWallet } from './judge.ts';
import type { OpenSeason } from './season.ts';
import { createWagmiConfig } from './wagmi.ts';

/** Everything that is created once for the open season instance. */
function createServices(season: OpenSeason, judge: JudgeWallet | undefined) {
  const wagmiConfig = createWagmiConfig(season.network, judge);
  const game: Game = {
    ...season,
    client: createGameClient(season.instance, season.network),
    sessionStore: indexedDbSessionKeyStore(),
  };
  return {
    wagmiConfig,
    queryClient: new QueryClient(),
    zamaConfig: createGameZamaConfig(wagmiConfig, season.network),
    game,
  };
}

/**
 * The wallet, the query cache, the Zama SDK, and the season instance for everything below, and
 * the opt-in "Sync across devices" (ADR 0024), which does nothing until the player turns it on.
 * With a judge wallet, the judge link's wallet is the only wallet of the tab.
 */
export function Providers({
  season,
  judge,
  children,
}: {
  readonly season: OpenSeason;
  readonly judge?: JudgeWallet | undefined;
  readonly children: ReactNode;
}) {
  const [services] = useState(() => createServices(season, judge));
  return (
    <WagmiProvider config={services.wagmiConfig}>
      <QueryClientProvider client={services.queryClient}>
        <ZamaProvider config={services.zamaConfig}>
          <GameContext value={services.game}>
            <CloudSync>{children}</CloudSync>
          </GameContext>
        </ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
