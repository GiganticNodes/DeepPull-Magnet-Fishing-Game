import { Badge, Button } from '@deeppull/ui';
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
    <nav className="dp-stack" aria-label="Seasons">
      <h3 className="dp-section">Pick a season</h3>
      <ul className="dp-seasons">
        {choices.map((choice) => {
          const current = choice.chainId === instance.chainId && choice.game === instance.game;
          const status = seasonStatus(choice, now);
          return (
            <li key={choice.season} className="dp-row">
              <Button
                tone={current ? 'primary' : 'quiet'}
                aria-current={current ? 'page' : undefined}
                onClick={() => {
                  if (!current)
                    window.location.assign(seasonHref(window.location.href, choice.season));
                }}
              >
                {seasonLabel(choice.season)}
              </Button>
              <Badge tone={status.tone}>{status.text}</Badge>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
