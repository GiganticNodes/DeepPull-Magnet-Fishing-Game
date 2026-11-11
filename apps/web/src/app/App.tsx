import './app.css';

import { Badge, Notice } from '@deeppull/ui';
import { useState } from 'react';

import { GameScreens } from '../screens/Game.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { NO_JUDGE_LINK, type JudgeLink } from './judge.ts';
import { Providers } from './Providers.tsx';
import { openSeason } from './season.ts';

/**
 * Root of the client: the season instance, the providers, and the screens.
 *
 * @param judgeLink What the page address held about a judge link, taken out of it at startup.
 */
export function App({ judgeLink = NO_JUDGE_LINK }: { readonly judgeLink?: JudgeLink }) {
  const [season] = useState(openSeason);
  return (
    <div className="dp-app">
      <header className="dp-app__header">
        <h1 className="dp-app__title">Deep Pull</h1>
        {season === undefined ? null : (
          <p className="dp-row">
            <Badge>Season: {season.instance.season}</Badge>
            {season.network.encrypted ? (
              <Badge tone="good">Sepolia</Badge>
            ) : (
              <Badge tone="warning">Local test chain: nothing is encrypted here</Badge>
            )}
          </p>
        )}
      </header>
      <main>
        {judgeLink.kind === 'invalid' ? (
          <Notice tone="warning">Judge link not valid.</Notice>
        ) : null}
        {season === undefined ? (
          <Notice tone="warning">
            No season is deployed for this build. Deploy a season, then build the client again.
          </Notice>
        ) : (
          <ErrorBoundary>
            <Providers
              season={season}
              judge={judgeLink.kind === 'judge' ? judgeLink.wallet : undefined}
            >
              <GameScreens />
            </Providers>
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}
