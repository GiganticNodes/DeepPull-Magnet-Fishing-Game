import { Button, Notice } from '@deeppull/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { seasonProblemText } from '../../chain/season-health.ts';
import { useSeasonHealth } from '../../chain/use-season-health.ts';

export interface SeasonProblemProps {
  /**
   * True where nothing can be shown without the season (the angler could not be read): the
   * notice stays while the season looks ready. Otherwise it shows only while a check finds a
   * problem.
   */
  readonly always?: boolean;
  /** Reads the season again: called by "Try again" and when a check finds the season ready. */
  readonly onRetry?: () => void;
  /** A second action after "Try again", such as the way back to the title screen. */
  readonly exit?: ReactNode;
}

/**
 * What stops the season from being played, with "Try again". The season is checked again by
 * itself (2 s, then up to 10 s apart) while this shows, and `onRetry` runs as soon as the node
 * answers with the game contract, so the page recovers once `pnpm dev:local` is ready.
 */
export function SeasonProblem({ always = false, onRetry, exit }: SeasonProblemProps) {
  const { network } = useGame();
  const { check, checkAgain } = useSeasonHealth(always);
  const [pressed, setPressed] = useState(false);
  const health = check?.health;

  const retry = useRef(onRetry);
  useEffect(() => {
    retry.current = onRetry;
  }, [onRetry]);
  const seen = useRef(health);
  useEffect(() => {
    if (health === 'ready' && seen.current !== 'ready') retry.current?.();
    seen.current = health;
  }, [health]);

  if (!always && (health === undefined || health === 'ready')) return null;
  return (
    <div className="dp-season-problem">
      <Notice tone="error">{seasonProblemText(health, network.name)}</Notice>
      <Button
        tone="quiet"
        busy={pressed}
        onClick={() => {
          setPressed(true);
          retry.current?.();
          void checkAgain().finally(() => {
            setPressed(false);
          });
        }}
      >
        Try again
      </Button>
      {exit}
    </div>
  );
}
