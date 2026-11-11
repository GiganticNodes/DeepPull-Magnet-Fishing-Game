import './app.css';

import { Badge, Notice } from '@deeppull/ui';
import { useState } from 'react';

import { GameScreens } from '../screens/Game.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { Providers } from './Providers.tsx';
import { openSeason } from './season.ts';

/** Root of the client: the season instance, the providers, and the screens. */
export function App() {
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
        {season === undefined ? (
          <Notice tone="warning">
            No season is deployed for this build. Deploy a season, then build the client again.
          </Notice>
        ) : (
          <ErrorBoundary>
            <Providers season={season}>
              <GameScreens />
            </Providers>
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}
