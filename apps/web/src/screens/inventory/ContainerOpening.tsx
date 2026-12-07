import {
  TREASURE_MAP_CODE,
  contentValue,
  type Container,
  type ContainerContent,
} from '@deeppull/game-data';
import { Notice, TIER_TONES, Tag } from '@deeppull/ui';

import { isBusy, type TransactionState } from '../../chain/transaction-machine.ts';
import { formatCoins } from '../../lib/format.ts';
import { useVeiledRecords } from '../../systems/container-reveal/reveal-veil.ts';
import { ContainerReveal } from '../container-reveal/ContainerReveal.tsx';
import { CatalogThumb } from '../thumbs.tsx';

export interface ContainerOpeningProps {
  /** The record of the container being opened. */
  readonly recordId: bigint;
  readonly container: Container;
  readonly state: TransactionState;
  /** What the container held, once decrypted. */
  readonly content: ContainerContent | undefined;
}

/**
 * The opening of a container (PRD 14): the reveal over the screen (`ContainerReveal`), and in the
 * sheet a line while the transaction runs, then what was inside on a catch tag in the color of
 * its tier (or the error line), which stays after the reveal closes. The tag waits for the
 * reveal's burst (`reveal-veil.ts`). Mount it with a new key per opening so that the reveal plays
 * and the tag swings.
 */
export function ContainerOpening(props: ContainerOpeningProps) {
  return (
    <>
      <ContainerReveal
        recordId={props.recordId}
        container={props.container}
        state={props.state}
        content={props.content}
      />
      <OpeningLine {...props} />
    </>
  );
}

/** The opening's line in the sheet. */
function OpeningLine({ recordId, container, state, content }: ContainerOpeningProps) {
  const veiled = useVeiledRecords().has(recordId);
  if (state.phase === 'failed') {
    return (
      <Notice tone="error">
        {state.failure?.message} {state.failure?.hint}
      </Notice>
    );
  }
  if (isBusy(state) || content === undefined || veiled) {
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
