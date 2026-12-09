import { Button } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { openableSeasons, seasonHref } from '../../app/season.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { seasonLabel, seasonStatus } from './season-text.ts';

/**
 * The season instance selector of the landing screen (PRD 14), shown when more than one
 * instance is deployed on the network. A choice opens the page again with `?season=<name>`;
 * the season name is public, and the rest of the URL stays as it is.
 */
export function SeasonPicker() {
  const { instance } = useGame();
  const now = useChainNow();
  const [choices] = useState(openableSeasons);
  if (choices.length < 2) return null;

  return (
    <nav className="dp-title-seasons" aria-label="Seasons">
      {choices.map((choice) => {
        const current = choice.chainId === instance.chainId && choice.game === instance.game;
        return (
          <Button
            key={choice.season}
            tone="quiet"
            className="dp-title-season"
            aria-current={current ? 'page' : undefined}
            onClick={() => {
              if (!current) window.location.assign(seasonHref(window.location.href, choice.season));
            }}
          >
            <span>{seasonLabel(choice.season)}</span>
            <span className="dp-title-season__status">{seasonStatus(choice, now).text}</span>
          </Button>
        );
      })}
    </nav>
  );
}
