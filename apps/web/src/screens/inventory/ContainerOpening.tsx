import {
  TREASURE_MAP_CODE,
  contentValue,
  type Container,
  type ContainerContent,
} from '@deeppull/game-data';
import { Notice, TIER_TONES, Tag } from '@deeppull/ui';

import { isBusy, type TransactionState } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';
import { CatalogThumb } from '../thumbs.tsx';

export interface ContainerOpeningProps {
  readonly container: Container;
  readonly state: TransactionState;
  /** What the container held, once decrypted. */
  readonly content: ContainerContent | undefined;
}

/**
 * The opening of a container (PRD 14): the chest shakes while the transaction runs, then what
 * was inside hangs on a catch tag in the color of its tier. Mount it with a new key per opening
 * so that its tag swings.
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
      <p className="dp-opening" role="status">
        <span className="dp-opening__chest">
          <CatalogThumb code={container.code} name={container.name} />
        </span>
        <span>Opening the {container.name}</span>
      </p>
    );
  }

  const map = content.code === TREASURE_MAP_CODE;
  return (
    <div className="dp-tag-slot" role="status">
      <Tag
        title={content.name}
        value={map ? '+1' : formatCoins(BigInt(contentValue(content.code)))}
        unit={map ? 'map' : 'coins'}
        tier={TIER_TONES[content.tier]}
      />
    </div>
  );
}
