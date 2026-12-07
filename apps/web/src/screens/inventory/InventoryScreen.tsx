import { seasonPhase } from '@deeppull/fhe-client';
import { vehicleByClass, type Container, type TierIndex } from '@deeppull/game-data';
import { Badge, Button, Row, RowList, Sheet, TIER_TONES, tierLabel } from '@deeppull/ui';
import { useState } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { usePlay } from '../../app/PlayContext.tsx';
import { isBusy } from '../../chain/transaction-machine.ts';
import { useChainNow } from '../../chain/use-chain-now.ts';
import { useRecordBook } from '../../chain/use-record-book.ts';
import { inventoryOf, type HeldItem } from '../../knowledge/inventory.ts';
import { formatCoins, formatWeight } from '../../lib/format.ts';
import { useVeiledRecords } from '../../systems/container-reveal/reveal-veil.ts';
import { ExhibitStatus } from '../museum/ExhibitStatus.tsx';
import { MuseumAction } from '../museum/MuseumAction.tsx';
import { RegisterConfirm, type PendingRegistration } from '../museum/RegisterButton.tsx';
import type { SheetPanelProps } from '../panels.ts';
import { RecordBookLag, RecordBookPending } from '../RecordBookStatus.tsx';
import { CatalogThumb } from '../thumbs.tsx';
import { ContainerOpening } from './ContainerOpening.tsx';
import { useContainerOpener } from './use-container-opener.ts';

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
  veiled,
  onOpen,
  onAsk,
}: {
  readonly held: HeldItem;
  readonly busy: boolean;
  /** True while the reveal of this container has not burst open yet: it still looks closed. */
  readonly veiled: boolean;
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
  if (held.content !== undefined && !veiled) {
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
      meta={`${veiled ? 'Opening' : 'Closed'}, ${formatWeight(held.grams)}`}
      action={
        onOpen === undefined || veiled ? undefined : (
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

/**
 * The foot of the inventory while a hold carries something: the way to the merchant's counter
 * in Town, or where the haul is sold when the chain puts the player elsewhere.
 */
function SaleFoot({ onSell }: { readonly onSell: (() => void) | undefined }) {
  if (onSell === undefined) {
    return <p className="dp-quiet">Sell your haul to the merchant in Town.</p>;
  }
  return <Button onClick={onSell}>Sell at the merchant</Button>;
}

/** What the inventory takes from the game board. */
export interface InventoryScreenProps extends SheetPanelProps {
  /**
   * Opens the merchant's counter, while the chain puts the player in Town: the catches are
   * sold there, never from this sheet. Undefined anywhere else.
   */
  readonly onSell?: (() => void) | undefined;
}

/**
 * The inventory (PRD 14): the catches in every hold, with the containers to open. Opening
 * works anywhere while the catch is still in its cargo; a closed container sells for nothing.
 * The catches are sold at the merchant's counter, which the foot of the sheet opens in Town.
 */
export function InventoryScreen({ open, onClose, onSell }: InventoryScreenProps) {
  const { instance } = useGame();
  const { profile } = usePlay();
  const book = useRecordBook();
  // Opening is a gameplay action: the contract refuses it after the season end.
  const ended = seasonPhase(instance, useChainNow()) === 'ended';
  const opener = useContainerOpener();
  const { opening, state } = opener;
  const [pending, setPending] = useState<PendingRegistration>();
  const veiled = useVeiledRecords();

  const holds = book.ready ? inventoryOf(book.records, profile) : [];
  const empty = holds.every((hold) => hold.items.length === 0);
  const sale = ended || empty ? undefined : <SaleFoot onSell={onSell} />;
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
        pending === undefined ? (
          sale
        ) : (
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
              recordId={opening.recordId}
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
                      veiled={veiled.has(held.record.id)}
                      onOpen={
                        ended
                          ? undefined
                          : (recordId, container) => {
                              void opener.open(recordId, container);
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
