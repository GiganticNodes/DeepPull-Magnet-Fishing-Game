import { seasonPhase, useGameDecryption } from '@deeppull/fhe-client';
import {
  contentByCode,
  vehicleByClass,
  type Container,
  type ContainerContent,
  type TierIndex,
} from '@deeppull/game-data';
import { Badge, Button, Row, RowList, Sheet, TIER_TONES, tierLabel } from '@deeppull/ui';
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
import { noteSwimBlocked } from '../../state/swim-hint-store.ts';
import { isSwimming } from '../../systems/player/water-state.ts';
import { ExhibitStatus } from '../museum/ExhibitStatus.tsx';
import { MuseumAction } from '../museum/MuseumAction.tsx';
import { RegisterConfirm, type PendingRegistration } from '../museum/RegisterButton.tsx';
import type { SheetPanelProps } from '../panels.ts';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';
import { CatalogThumb } from '../thumbs.tsx';
import { ContainerOpening } from './ContainerOpening.tsx';

/** The tier of a catch and its weight, under its name. */
function TierMeta({ tier, detail }: { readonly tier: TierIndex; readonly detail: string }) {
  const tone = TIER_TONES[tier];
  return (
    <>
      <Badge tone={tone}>{tierLabel(tone)}</Badge> {detail}
    </>
  );
}

/** The row of one catch in a hold. */
function HeldRow({
  held,
  busy,
  onOpen,
  onAsk,
}: {
  readonly held: HeldItem;
  readonly busy: boolean;
  /** Undefined when containers can no longer be opened: the season is over. */
  readonly onOpen: ((recordId: bigint, container: Container) => void) | undefined;
  readonly onAsk: (pending: PendingRegistration) => void;
}) {
  if (held.kind === 'item') {
    return (
      <Row
        media={<CatalogThumb code={held.item.code} name={held.item.name} />}
        label={held.item.name}
        meta={<TierMeta tier={held.item.tier} detail={formatWeight(held.grams)} />}
        value={formatCoins(BigInt(held.value))}
        unit="coins"
        action={<MuseumAction record={held.record} name={held.item.name} onAsk={onAsk} />}
      />
    );
  }
  if (held.content !== undefined) {
    return (
      <Row
        media={<CatalogThumb code={held.content.code} name={held.content.name} />}
        label={held.content.name}
        meta={<TierMeta tier={held.content.tier} detail={`from a ${held.container.name}`} />}
        value={formatCoins(BigInt(held.value))}
        unit="coins"
        action={
          <MuseumAction
            record={held.record}
            name={`${held.container.name} with ${held.content.name}`}
            onAsk={onAsk}
          />
        }
      />
    );
  }
  return (
    <Row
      media={<CatalogThumb code={held.container.code} name={held.container.name} />}
      label={held.container.name}
      meta={`Closed, ${formatWeight(held.grams)}`}
      action={
        onOpen === undefined ? undefined : (
          <Button
            tone="quiet"
            busy={busy}
            aria-label={`Open the ${held.container.name}`}
            onClick={() => {
              onOpen(held.record.id, held.container);
            }}
          >
            Open
          </Button>
        )
      }
    />
  );
}

/** The opening on screen: a new key per opening makes its tag swing. */
interface Opening {
  readonly key: number;
  readonly container: Container;
  readonly content: ContainerContent | undefined;
}

/**
 * The inventory (PRD 14): the catches in every hold, with the containers to open. Opening
 * works anywhere while the catch is still in its cargo; a closed container sells for nothing.
 */
export function InventoryScreen({ open, onClose }: SheetPanelProps) {
  const { client, instance } = useGame();
  const { wallet, account, profile } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const book = useRecordBook();
  const refreshRecords = useRecordRefresh();
  const refresh = usePlayerRefresh();
  const { state, machine } = useTransactionMachine();
  // Opening is a gameplay action: the contract refuses it after the season end.
  const ended = seasonPhase(instance, useChainNow()) === 'ended';
  const [opening, setOpening] = useState<Opening>();
  const [pending, setPending] = useState<PendingRegistration>();

  const openContainer = async (recordId: bigint, container: Container): Promise<void> => {
    // A swimmer has no hands free for a container: the hint says to get out first.
    if (isSwimming()) {
      noteSwimBlocked('inventory');
      return;
    }
    const key = (opening?.key ?? 0) + 1;
    setOpening({ key, container, content: undefined });
    const outcome = await openAndReveal(machine, {
      send: () => client.write(account, 'openContainer', [recordId]),
      confirm: (hash) => client.confirm(hash),
      readRecord: () => client.read('getRecord', [wallet, recordId]),
      decryptOwn: (handles) => decryption.decryptOwn(handles),
      describeFailure,
    });
    if (outcome.ok && outcome.value !== undefined) {
      setOpening({ key, container, content: contentByCode(outcome.value) });
    }
    // A failed read leaves the record as it was; the loader and the next refresh catch up.
    await Promise.all([
      refreshRecords([recordId], outcome.ok ? (raw) => raw.opened : undefined),
      refresh(),
    ]).catch(() => undefined);
  };

  const holds = book.ready ? inventoryOf(book.records, profile) : [];
  const empty = holds.every((hold) => hold.items.length === 0);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Inventory"
      help={
        ended
          ? 'The season is over: containers stay closed.'
          : 'Open containers anywhere; a closed one sells for nothing.'
      }
      footer={
        pending === undefined ? undefined : (
          <RegisterConfirm
            pending={pending}
            onDone={() => {
              setPending(undefined);
            }}
          />
        )
      }
    >
      {book.ready ? (
        <>
          <RecordBookLag book={book} />
          <ExhibitStatus />
          {opening === undefined ? null : (
            <ContainerOpening
              key={opening.key}
              container={opening.container}
              state={state}
              content={opening.content}
            />
          )}
          {empty ? <p className="dp-quiet">Nothing in your holds.</p> : null}
          {holds.map((hold) =>
            hold.items.length === 0 ? null : (
              <section
                key={hold.vehicleClass}
                className="dp-shelf"
                aria-label={`${vehicleByClass(hold.vehicleClass).name} hold`}
              >
                <h3 className="dp-section">{vehicleByClass(hold.vehicleClass).name}</h3>
                <RowList label={`${vehicleByClass(hold.vehicleClass).name} hold`}>
                  {hold.items.map((held) => (
                    <HeldRow
                      key={held.record.id.toString()}
                      held={held}
                      busy={isBusy(state)}
                      onOpen={
                        ended
                          ? undefined
                          : (recordId, container) => {
                              void openContainer(recordId, container);
                            }
                      }
                      onAsk={setPending}
                    />
                  ))}
                </RowList>
              </section>
            ),
          )}
        </>
      ) : (
        <RecordBookPending book={book} reading="Reading your catches" subject="Your catches" />
      )}
    </Sheet>
  );
}
