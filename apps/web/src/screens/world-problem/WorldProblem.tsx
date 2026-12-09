import { Button } from '@deeppull/ui';

import { WORLD_FAILURE_TEXT, type WorldFailure } from '../../scenes/world-failure.ts';
import './world-problem.css';

export interface WorldProblemProps {
  readonly failure: WorldFailure;
  /** "Reload the 3D view": mounts a new world, or reloads the page (`reloadsPage`). */
  readonly onReload: () => void;
  /** True while another canvas is open (the museum): the note hides with the world. */
  readonly hidden?: boolean;
}

/**
 * What shows over the world area when the 3D view is not there (bug 149): one short line and
 * "Reload the 3D view", instead of the page color behind the HUD. It never shows the error: an
 * error may hold values the player decrypted.
 */
export function WorldProblem({ failure, onReload, hidden = false }: WorldProblemProps) {
  const classes = [
    'dp-world-problem',
    'dp-slab',
    'dp-slab--md',
    'dp-stone--stone',
    hidden ? 'dp-world-problem--hidden' : undefined,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} role="status" aria-hidden={hidden}>
      <p className="dp-world-problem__text">{WORLD_FAILURE_TEXT[failure]}</p>
      <Button tone="quiet" onClick={onReload}>
        Reload the 3D view
      </Button>
    </div>
  );
}
