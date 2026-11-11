import './app.css';

import { Badge, Notice } from '@deeppull/ui';
import { useState } from 'react';

import { seasonLabel } from '../screens/connect/season-text.ts';
import { GameScreens } from '../screens/Game.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { NO_JUDGE_LINK, type JudgeLink } from './judge.ts';
import { Providers } from './Providers.tsx';
import { openSeason } from './season.ts';

/**
 * Root of the client: the season instance, the providers, and the screens. The header names the
 * game, the season, and the network; in the game it is read by screen readers only, and the
 * world takes the screen.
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
          <p className="dp-app__tags">
            <Badge>{seasonLabel(season.instance.season)}</Badge>
            {season.network.encrypted ? (
              <Badge tone="good">Sepolia</Badge>
            ) : (
              <Badge tone="warning">Local chain, not encrypted</Badge>
            )}
          </p>
        )}
      </header>
      <main className="dp-app__main">
        {judgeLink.kind === 'invalid' ? (
          <Notice tone="warning">Judge link not valid.</Notice>
        ) : null}
        {season === undefined ? (
          <Notice tone="warning">
            No season is deployed for this build. Deploy one, then build again.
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
