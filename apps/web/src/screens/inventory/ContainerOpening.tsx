import {
  TREASURE_MAP_CODE,
  contentValue,
  type Container,
  type ContainerContent,
} from '@deeppull/game-data';
import { Badge, Notice, tierLabel, TIER_TONES } from '@deeppull/ui';

import { isBusy, type TransactionState } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';

export interface ContainerOpeningProps {
  readonly container: Container;
  readonly state: TransactionState;
  /** What the container held, once decrypted. */
  readonly content: ContainerContent | undefined;
}

/**
 * The opening of a container (PRD 14): the box shakes while the transaction runs, then lights
 * up in the color of the content's tier and shows what was inside.
 */
export function ContainerOpening({ container, state, content }: ContainerOpeningProps) {
  if (state.phase === 'failed') {
    return (
      <Notice tone="error">
        {state.failure?.message} {state.failure?.hint}
      </Notice>
    );
  }
  if (isBusy(state) || content === undefined) {
    return (
      <div className="dp-opening dp-opening--shaking" role="status">
        <span className="dp-opening__box" aria-hidden="true" />
        <span>Opening the {container.name}...</span>
      </div>
    );
  }

  const tone = TIER_TONES[content.tier];
  const value = contentValue(content.code);
  return (
    <div className={`dp-opening dp-opening--open dp-opening--${tone}`} role="status">
      <span className="dp-opening__box" aria-hidden="true" />
      <div className="dp-stack">
        <strong>
          The {container.name} held: {content.name}
        </strong>
        <Badge tone={tone}>{tierLabel(tone)}</Badge>
        <span>
          {content.code === TREASURE_MAP_CODE
            ? 'A Torn Treasure Map: use it on a cell of a private lake to raise an Epic or Legendary find there.'
            : `Worth ${formatCoins(BigInt(value))} coins, added to the cargo.`}
        </span>
      </div>
    </div>
  );
}
