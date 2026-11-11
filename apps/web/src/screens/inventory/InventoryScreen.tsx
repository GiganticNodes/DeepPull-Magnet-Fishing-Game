import { seasonPhase, useGameDecryption } from '@deeppull/fhe-client';
import {
  contentByCode,
  vehicleByClass,
  type Container,
  type ContainerContent,
} from '@deeppull/game-data';
import { Button, Card, Notice, Panel, TIER_TONES } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { describeFailure } from '../../chain/errors.ts';
import { openAndReveal } from '../../chain/open-container.ts';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { usePlayerRefresh } from '../../chain/use-player.ts';
import { useRecordBook, useRecordRefresh } from '../../chain/use-record-book.ts';
import { useTransactionMachine } from '../../chain/use-transaction.ts';
import { inventoryOf, type HeldItem } from '../../knowledge/inventory.ts';
import { formatCoins, formatWeight } from '../../lib/format.ts';
import { MuseumAction } from '../museum/MuseumAction.tsx';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';
import { ContainerOpening } from './ContainerOpening.tsx';

/** The card of one catch in a hold. */
function HeldCard({
  held,
  busy,
  onOpen,
}: {
  readonly held: HeldItem;
  readonly busy: boolean;
  /** Undefined when containers can no longer be opened: the season is over. */
  readonly onOpen: ((recordId: bigint, container: Container) => void) | undefined;
}) {
  if (held.kind === 'item') {
    return (
      <Card
        title={held.item.name}
        subtitle={`${formatWeight(held.grams)}, worth ${formatCoins(BigInt(held.value))} coins`}
        tier={TIER_TONES[held.item.tier]}
        level={4}
      >
        <MuseumAction record={held.record} name={held.item.name} />
      </Card>
    );
  }
  if (held.content !== undefined) {
    return (
      <Card
        title={held.content.name}
        subtitle={`From a ${held.container.name}, worth ${formatCoins(BigInt(held.value))} coins`}
        tier={TIER_TONES[held.content.tier]}
        level={4}
      >
        <MuseumAction
          record={held.record}
          name={`${held.container.name} with ${held.content.name}`}
        />
      </Card>
    );
  }
  return (
    <Card title={held.container.name} subtitle={`${formatWeight(held.grams)}, closed`} level={4}>
      {onOpen === undefined ? null : (
        <Button
          busy={busy}
          aria-label={`Open the ${held.container.name}`}
          onClick={() => {
            onOpen(held.record.id, held.container);
          }}
        >
          Open
        </Button>
      )}
    </Card>
  );
}

/**
 * The inventory (PRD 14): the catches in every hold, with the containers to open. Opening
 * works anywhere while the catch is still in its cargo; a closed container sells for nothing.
 */
export function InventoryScreen() {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const book = useRecordBook();
  const refreshRecords = useRecordRefresh();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  // Opening is a gameplay action: the contract refuses it after the season end.
  const ended = seasonPhase(instance, useChainNow()) === 'ended';
  const [opening, setOpening] = useState<{
    readonly container: Container;
    readonly content: ContainerContent | undefined;
  }>();

  const open = async (recordId: bigint, container: Container): Promise<void> => {
    setOpening({ container, content: undefined });
    const outcome = await openAndReveal(machine, {
      send: () => client.write(account, 'openContainer', [recordId]),
      confirm: (hash) => client.confirm(hash),
      readRecord: () => client.read('getRecord', [wallet, recordId]),
      decryptOwn: (handles) => decryption.decryptOwn(handles),
      describeFailure,
    });
    if (outcome.ok && outcome.value !== undefined) {
      setOpening({ container, content: contentByCode(outcome.value) });
    }
    // A failed read leaves the record as it was; the loader and the next refresh catch up.
    await Promise.all([
      refreshRecords([recordId], outcome.ok ? (raw) => raw.opened : undefined),
      refresh(),
    ]).catch(() => undefined);
  };

  if (!book.ready) {
    return <RecordBookPending book={book} reading="Reading your catches" subject="Your catches" />;
  }

  const holds = inventoryOf(book.records, profile);
  const empty = holds.every((hold) => hold.items.length === 0);
  return (
    <Panel title="Inventory">
      <RecordBookLag book={book} />
      {ended ? (
        <p>
          The season is over: containers stay closed, and cargo left in a hold no longer counts.
        </p>
      ) : null}
      {opening === undefined ? null : (
        <ContainerOpening container={opening.container} state={state} content={opening.content} />
      )}
      {empty ? <p>Your holds are empty. Every catch lands here until you sell it.</p> : null}
      {holds.map((hold) =>
        hold.items.length === 0 ? null : (
          <section
            key={hold.vehicleClass}
            aria-label={`${vehicleByClass(hold.vehicleClass).name} hold`}
          >
            <h3 className="dp-section">{vehicleByClass(hold.vehicleClass).name}</h3>
            {hold.unopened.length === 0 || ended ? null : (
              <Notice tone="warning">
                {hold.unopened.length === 1
                  ? 'One container is still closed.'
                  : `${hold.unopened.length} containers are still closed.`}{' '}
                A closed container sells for nothing.
              </Notice>
            )}
            <div className="dp-cards">
              {hold.items.map((held) => (
                <HeldCard
                  key={held.record.id.toString()}
                  held={held}
                  busy={isBusy(state)}
                  onOpen={
                    ended
                      ? undefined
                      : (recordId, container) => {
                          void open(recordId, container);
                        }
                  }
                />
              ))}
            </div>
          </section>
        ),
      )}
    </Panel>
  );
}
